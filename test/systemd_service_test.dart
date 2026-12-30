import 'dart:async';

import 'package:dartssh2/dartssh2.dart';
import 'package:test/test.dart';

import 'package:host_deck/server/core/ssh/ssh_connection_handle.dart';
import 'package:host_deck/server/core/ssh/ssh_operation_limiter.dart';
import 'package:host_deck/server/core/ssh/ssh_repository.dart';
import 'package:host_deck/server/core/ssh/ssh_session.dart';
import 'package:host_deck/server/features/systemd/systemd_service.dart';
import 'package:host_deck/server/features/systemd/systemd_service_models.dart';

class _FakeSshRepository extends SshRepository {
  final SshExecResult Function(String command, String? stdin)? onExecWithResult;
  final List<String> recordedCommands = [];
  final List<String?> recordedStdins = [];

  _FakeSshRepository({this.onExecWithResult});

  @override
  Future<String> exec(SshOperationContext session, String command) async {
    recordedCommands.add(command);
    return '';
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
    recordedCommands.add(command);
    recordedStdins.add(stdin);
    return onExecWithResult?.call(command, stdin) ??
        const SshExecResult(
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
  final String id = 'sess-sd';
  @override
  final String connectionId = 'conn-sd';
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
  group('SystemdService validation', () {
    test('validates unit names and normalizes .service suffix', () {
      expect(SystemdService.validateUnitName('nginx'), 'nginx.service');
      expect(SystemdService.validateUnitName('nginx.service'), 'nginx.service');
      expect(
        SystemdService.validateUnitName('wg-quick@wg0.service'),
        'wg-quick@wg0.service',
      );
      expect(
        () => SystemdService.validateUnitName('nginx; rm -rf /'),
        throwsArgumentError,
      );
      expect(
        () => SystemdService.validateUnitName('../etc/passwd'),
        throwsArgumentError,
      );
      expect(() => SystemdService.validateUnitName(''), throwsArgumentError);
    });

    test('validates scope, action, and journalctl priority', () {
      expect(SystemdService.parseScope(null), SystemdScope.system);
      expect(SystemdService.parseScope('user'), SystemdScope.user);
      expect(() => SystemdService.parseScope('root'), throwsArgumentError);

      expect(SystemdService.validateAction('restart'), 'restart');
      expect(() => SystemdService.validateAction('kill'), throwsArgumentError);

      expect(SystemdService.validatePriority('err'), 'err');
      expect(SystemdService.validatePriority(''), isNull);
      expect(
        () => SystemdService.validatePriority('err;id'),
        throwsArgumentError,
      );
    });
  });

  group('SystemdService list & detail parsing', () {
    test(
      'merges list-units and list-unit-files, skips templates, sorts failed first',
      () {
        const sample = '''
__HD_SD_META__
uid=0
used_sudo=0
has_systemctl=1
has_systemd=1
user_bus_ready=1
__HD_SD_UNITS__
sshd.service           loaded active   running OpenBSD Secure Shell server
nginx.service          loaded active   running A high performance web server
worker.service         loaded failed   failed  Background Worker Daemon
__HD_SD_FILES__
nginx.service          enabled
sshd.service           enabled
worker.service         enabled
postgresql.service     disabled
getty@.service         enabled
''';

        final snapshot = SystemdService.parseListOutput(
          sample,
          scope: SystemdScope.system,
        );

        expect(snapshot.available, isTrue);
        expect(snapshot.isRoot, isTrue);
        expect(snapshot.canManage, isTrue);
        expect(snapshot.items.length, 4);

        // Order: failed -> active (alphabetical) -> inactive (alphabetical)
        expect(snapshot.items.map((e) => e.name).toList(), [
          'worker.service',
          'nginx.service',
          'sshd.service',
          'postgresql.service',
        ]);

        final worker = snapshot.items[0];
        expect(worker.activeState, 'failed');
        expect(worker.unitFileState, 'enabled');

        final sshd = snapshot.items[2];
        expect(sshd.isCritical, isTrue);

        final pg = snapshot.items[3];
        expect(pg.activeState, 'inactive');
        expect(pg.unitFileState, 'disabled');
      },
    );

    test(
      'reports unavailable cleanly when host is not booted with systemd',
      () {
        const sample = '''
__HD_SD_META__
uid=0
used_sudo=0
has_systemctl=1
has_systemd=0
user_bus_ready=1
__HD_SD_UNITS__
__HD_SD_FILES__
''';

        final snapshot = SystemdService.parseListOutput(
          sample,
          scope: SystemdScope.system,
        );
        expect(snapshot.available, isFalse);
        expect(snapshot.unavailableReason, contains('systemd'));
        expect(snapshot.items, isEmpty);
      },
    );

    test('parses systemctl show properties cleanly', () {
      const showOutput = '''
Id=nginx.service
Description=A high performance web server and a reverse proxy server
LoadState=loaded
ActiveState=active
SubState=running
UnitFileState=enabled
MainPID=1248
MemoryCurrent=24576000
CPUUsageNSec=18446744073709551615
TasksCurrent=5
FragmentPath=/etc/systemd/system/nginx.service
DropInPaths=/etc/systemd/system/nginx.service.d/override.conf
ExecStart={ path=/usr/sbin/nginx ; argv[]=/usr/sbin/nginx -g daemon on; master_process on; ; ignore_errors=no }
User=www-data
WorkingDirectory=/var/www
Restart=on-failure
ActiveEnterTimestamp=Wed 2026-12-30 12:00:00 CST
InactiveEnterTimestamp=
Result=success
CanReload=yes
''';

      final detail = SystemdService.parseShowOutput(
        showOutput,
        fallbackName: 'nginx.service',
        scope: SystemdScope.system,
      );

      expect(detail.name, 'nginx.service');
      expect(detail.mainPid, 1248);
      expect(detail.memoryCurrentBytes, 24576000);
      expect(
        detail.cpuUsageNsec,
        isNull,
      ); // 18446744073709551615 treated as unset
      expect(detail.tasksCurrent, 5);
      expect(detail.fragmentPath, '/etc/systemd/system/nginx.service');
      expect(detail.dropInPaths, [
        '/etc/systemd/system/nginx.service.d/override.conf',
      ]);
      expect(detail.execStart, '/usr/sbin/nginx -g daemon on');
      expect(detail.user, 'www-data');
      expect(detail.canReload, isTrue);
      expect(detail.isCustom, isTrue);
      expect(detail.isCritical, isFalse);
    });
  });

  group('SystemdService operations', () {
    test(
      'saveUnitFile writes via stdin to FragmentPath and runs daemon-reload',
      () async {
        final repo = _FakeSshRepository(
          onExecWithResult: (command, stdin) {
            if (command.contains('--property=FragmentPath')) {
              return const SshExecResult(
                stdout: '/etc/systemd/system/demo.service\n',
                stderr: '',
                exitCode: 0,
                durationMs: 1,
                truncated: false,
              );
            }
            return const SshExecResult(
              stdout: '',
              stderr: '',
              exitCode: 0,
              durationMs: 1,
              truncated: false,
            );
          },
        );
        final service = SystemdService(repo);
        const unitBody =
            '[Unit]\nDescription=Demo\n[Service]\nExecStart=/bin/true\n';

        final saved = await service.saveUnitFile(
          _FakeSshSession(),
          'demo.service',
          unitBody,
          scope: SystemdScope.system,
          reload: true,
        );

        expect(saved.path, '/etc/systemd/system/demo.service');
        expect(saved.content, unitBody);
        expect(repo.recordedCommands.length, 3);
        expect(
          repo.recordedCommands[1],
          contains('/etc/systemd/system/demo.service'),
        );
        expect(repo.recordedStdins[1], unitBody);
        expect(repo.recordedCommands[2], contains('systemctl daemon-reload'));
      },
    );

    test(
      'surfaces clear Chinese permission error when sudo -n fails',
      () async {
        final repo = _FakeSshRepository(
          onExecWithResult: (_, _) => const SshExecResult(
            stdout: '',
            stderr: 'PERMISSION_DENIED_SUDO_REQUIRED',
            exitCode: 126,
            durationMs: 1,
            truncated: false,
          ),
        );
        final service = SystemdService(repo);

        expect(
          () => service.performAction(
            _FakeSshSession(),
            'nginx.service',
            'restart',
          ),
          throwsA(
            predicate((e) => e is StateError && e.message.contains('权限不足')),
          ),
        );
      },
    );
  });
}
