import 'dart:async';

import 'package:dartssh2/dartssh2.dart';
import 'package:test/test.dart';

import 'package:host_deck/server/core/ssh/ssh_connection_handle.dart';
import 'package:host_deck/server/core/ssh/ssh_operation_limiter.dart';
import 'package:host_deck/server/core/ssh/ssh_repository.dart';
import 'package:host_deck/server/core/ssh/ssh_session.dart';
import 'package:host_deck/server/features/firewall/firewall_models.dart';
import 'package:host_deck/server/features/firewall/firewall_service.dart';

class _FakeSshRepository extends SshRepository {
  final String statusOutput;
  final List<String> commands = [];

  _FakeSshRepository(this.statusOutput);

  @override
  Future<String> exec(SshOperationContext session, String command) async {
    commands.add(command);
    return statusOutput;
  }

  @override
  Future<SshExecResult> execWithResult(
    SshOperationContext session,
    String command, {
    String? cwd,
    Duration? timeout,
    String? stdin,
    int? maxOutputBytes,
    bool login = true,
    Future<void>? cancellation,
    bool Function()? isCancelled,
  }) async {
    commands.add(command);
    return const SshExecResult(
      stdout: '',
      stderr: '',
      exitCode: 0,
      durationMs: 1,
      truncated: false,
    );
  }
}

class _FakeSshSession implements SshSession {
  @override
  final String id = 'sess-fw';
  @override
  final String connectionId = 'conn-fw';
  @override
  final SshOperationLimiter operationLimiter = SshOperationLimiter(
    maxConcurrentOperations: 4,
  );

  @override
  SSHClient get client => throw UnimplementedError();

  @override
  SSHSession? get shell => null;

  @override
  Stream<String> get output => const Stream.empty();

  @override
  StreamController<String> get outputController => throw UnimplementedError();

  @override
  Future<SshOperationPermit> acquireOperation() => operationLimiter.acquire();

  @override
  Future<T> runOperation<T>(FutureOr<T> Function() action) =>
      operationLimiter.run(action);

  @override
  Future<SftpClient> sftp() => throw UnimplementedError();

  @override
  Future<void> close() async {}
}

void main() {
  group('FirewallService validation & command builders', () {
    test('validates ports, ranges, sources, and blocks unsafe inputs', () {
      expect(FirewallService.validatePortSpec('8080'), '8080');
      expect(FirewallService.validatePortSpec('8000-8010'), '8000:8010');
      expect(() => FirewallService.validatePortSpec('0'), throwsArgumentError);
      expect(
        () => FirewallService.validatePortSpec('9000:8000'),
        throwsArgumentError,
      );
      expect(
        () => FirewallService.validatePortSpec('80;id'),
        throwsArgumentError,
      );

      expect(FirewallService.validateSource('10.0.0.0/8'), '10.0.0.0/8');
      expect(FirewallService.validateSource('2001:db8::/32'), '2001:db8::/32');
      expect(FirewallService.validateSource('Anywhere'), isNull);
      expect(
        () => FirewallService.validateSource('999.0.0.1'),
        throwsArgumentError,
      );
      expect(
        () => FirewallService.validateSource('10.0.0.1; rm -rf /'),
        throwsArgumentError,
      );
    });

    test('builds safe UFW and firewalld add commands', () {
      expect(
        FirewallService.buildUfwAddCommand(
          action: 'allow',
          port: '8080',
          protocol: 'tcp',
          comment: 'Web App',
        ),
        "ufw allow '8080/tcp' comment 'Web App'",
      );

      expect(
        FirewallService.buildUfwAddCommand(
          action: 'deny',
          port: '3306',
          protocol: 'tcp',
          source: '10.0.0.0/8',
        ),
        "ufw deny from '10.0.0.0/8' to any port '3306' proto tcp",
      );

      expect(
        FirewallService.buildFirewalldAddCommand(
          action: 'allow',
          port: '8000:8010',
          protocol: 'tcp',
          zone: 'public',
        ),
        "firewall-cmd --permanent --zone='public' --add-port='8000-8010/tcp'",
      );

      expect(
        FirewallService.buildFirewalldAddCommand(
          action: 'deny',
          port: '3306',
          protocol: 'tcp',
          source: '10.0.0.5',
          zone: 'public',
        ),
        "firewall-cmd --permanent --zone='public' --add-rich-rule='rule family=\"ipv4\" source address=\"10.0.0.5\" port port=\"3306\" protocol=\"tcp\" drop'",
      );
    });
  });

  group('FirewallService parsing', () {
    test('parses UFW verbose + numbered rules and marks SSH protection', () {
      const sample = '''
__HD_FW_META__
uid=0
used_sudo=0
has_docker_sock=1
backend=ufw
firewalld_state=stopped
active_zone=
zones=
__HD_FW_VERBOSE__
Status: active
Logging: on (low)
Default: deny (incoming), allow (outgoing), disabled (routed)
__HD_FW_NUMBERED__
Status: active

     To                         Action      From
     --                         ------      ----
[ 1] 22/tcp                     ALLOW IN    Anywhere                   # HostDeck SSH
[ 2] 8080/tcp                   ALLOW IN    10.0.0.0/8                 # Internal API
[ 3] 443/tcp (v6)               ALLOW IN    Anywhere (v6)
__HD_FW_ZONE__
''';

      final snapshot = FirewallService.parseInspectOutput(sample, sshPort: 22);
      expect(snapshot.backend, FirewallBackend.ufw);
      expect(snapshot.available, isTrue);
      expect(snapshot.active, isTrue);
      expect(snapshot.defaultIncoming, 'deny');
      expect(snapshot.defaultOutgoing, 'allow');
      expect(snapshot.dockerRunning, isTrue);
      expect(snapshot.sshPortAllowed, isTrue);
      expect(snapshot.rules.length, 3);

      expect(snapshot.rules[0].id, '1');
      expect(snapshot.rules[0].port, '22');
      expect(snapshot.rules[0].comment, 'HostDeck SSH');
      expect(snapshot.rules[0].isSshProtected, isTrue);

      expect(snapshot.rules[1].source, '10.0.0.0/8');
      expect(snapshot.rules[1].isSshProtected, isFalse);

      expect(snapshot.rules[2].ipv6, isTrue);
      expect(snapshot.rules[2].port, '443');
    });

    test('parses firewalld zone services, ports, and rich rules', () {
      const sample = '''
__HD_FW_META__
uid=1000
used_sudo=1
has_docker_sock=0
backend=firewalld
firewalld_state=running
active_zone=public
zones=block dmz drop external home internal public trusted work
__HD_FW_VERBOSE__
__HD_FW_NUMBERED__
__HD_FW_ZONE__
public (active)
  target: default
  services: cockpit dhcpv6-client ssh
  ports: 8080/tcp 5000-5010/udp
  rich rules:
    rule family="ipv4" source address="192.168.1.0/24" port port="5432" protocol="tcp" accept
''';

      final snapshot = FirewallService.parseInspectOutput(sample, sshPort: 22);
      expect(snapshot.backend, FirewallBackend.firewalld);
      expect(snapshot.active, isTrue);
      expect(snapshot.usedSudo, isTrue);
      expect(snapshot.canManage, isTrue);
      expect(snapshot.activeZone, 'public');
      expect(snapshot.zones, contains('public'));
      expect(snapshot.sshPortAllowed, isTrue);
      expect(snapshot.rules.length, 6);

      final sshService = snapshot.rules.firstWhere((r) => r.service == 'ssh');
      expect(sshService.isSshProtected, isTrue);

      final portRange = snapshot.rules.firstWhere((r) => r.port == '5000:5010');
      expect(portRange.protocol, 'udp');

      final richRule = snapshot.rules.firstWhere((r) => r.kind == 'rich');
      expect(richRule.source, '192.168.1.0/24');
      expect(richRule.port, '5432');
      expect(richRule.action, 'allow');
    });
  });

  group('FirewallService SSH lockout protection', () {
    const ufwActiveWithSsh = '''
__HD_FW_META__
uid=0
used_sudo=0
has_docker_sock=0
backend=ufw
firewalld_state=stopped
active_zone=
zones=
__HD_FW_VERBOSE__
Status: active
Default: deny (incoming), allow (outgoing)
__HD_FW_NUMBERED__
[ 1] 2222/tcp                   ALLOW IN    Anywhere
[ 2] 80/tcp                     ALLOW IN    Anywhere
__HD_FW_ZONE__
''';

    test('blocks denying active SSH port unless force=true', () async {
      final service = FirewallService(_FakeSshRepository(ufwActiveWithSsh));
      expect(
        () => service.addRule(
          _FakeSshSession(),
          const FirewallRuleInput(
            action: 'deny',
            port: '2222',
            protocol: 'tcp',
          ),
          sshPort: 2222,
        ),
        throwsArgumentError,
      );
    });

    test(
      'blocks deleting the only rule allowing active SSH port unless force=true',
      () async {
        final service = FirewallService(_FakeSshRepository(ufwActiveWithSsh));
        expect(
          () => service.deleteRule(
            _FakeSshSession(),
            const FirewallRuleDeleteInput(id: '1', kind: 'port'),
            sshPort: 2222,
          ),
          throwsArgumentError,
        );
      },
    );

    test('ensures SSH port is allowed before enabling inactive UFW', () async {
      const inactiveUfw = '''
__HD_FW_META__
uid=0
used_sudo=0
has_docker_sock=0
backend=ufw
firewalld_state=stopped
active_zone=
zones=
__HD_FW_VERBOSE__
Status: inactive
__HD_FW_NUMBERED__
Status: inactive
__HD_FW_ZONE__
''';
      final repo = _FakeSshRepository(inactiveUfw);
      final service = FirewallService(repo);
      await service.setEnabled(
        _FakeSshSession(),
        enabled: true,
        ensureSshAllowed: true,
        sshPort: 2222,
      );
      expect(
        repo.commands.any(
          (cmd) =>
              cmd.contains("ufw allow 2222/tcp comment 'HostDeck SSH'") &&
              cmd.contains('ufw --force enable'),
        ),
        isTrue,
      );
    });
  });
}
