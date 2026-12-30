import 'dart:async';

import 'package:dartssh2/dartssh2.dart';
import 'package:test/test.dart';

import 'package:host_deck/server/core/ssh/ssh_connection_handle.dart';
import 'package:host_deck/server/core/ssh/ssh_operation_limiter.dart';
import 'package:host_deck/server/core/ssh/ssh_repository.dart';
import 'package:host_deck/server/core/ssh/ssh_session.dart';
import 'package:host_deck/server/features/docker/docker_container.dart';
import 'package:host_deck/server/features/docker/docker_container_service.dart';
import 'package:host_deck/server/features/docker/docker_engine_mapper.dart';
import 'package:host_deck/server/features/docker/docker_engine_repository.dart';
import 'package:host_deck/server/features/ports/listening_port.dart';
import 'package:host_deck/server/features/ports/port_service.dart';

class _FakeSshRepository extends SshRepository {
  final String output;

  _FakeSshRepository(this.output);

  @override
  Future<String> exec(
    SshOperationContext session,
    String command, {
    bool login = true,
  }) async => output;
}

class _FakeDockerContainerService extends DockerContainerService {
  final List<DockerContainer> containers;
  final bool shouldThrow;
  int callCount = 0;

  _FakeDockerContainerService(this.containers, {this.shouldThrow = false})
    : super(
        DockerEngineRepository(
          endpointProvider: (_) async => Uri.parse('http://127.0.0.1:1'),
        ),
        DockerEngineMapper(),
      );

  @override
  Future<List<DockerContainer>> listContainers(
    SshConnectionHandle session,
  ) async {
    callCount++;
    if (shouldThrow) {
      throw StateError('Docker socket unavailable');
    }
    return containers;
  }
}

class _FakeSshSession implements SshSession {
  @override
  final String id = 'sess-1';
  @override
  final String connectionId = 'conn-1';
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
  group('PortService parsing', () {
    test(
      'parses ss output with IPv4, IPv6, interface scope, multi-pid and ps enrichment',
      () async {
        const sample = '''
__HD_META__
uid=0
used_sudo=0
has_docker_sock=1
source=ss
__HD_PORTS__
Netid State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process
tcp   LISTEN 0      128    0.0.0.0:22         0.0.0.0:*         users:(("sshd",pid=512,fd=3))
tcp   LISTEN 0      511    0.0.0.0:8080       0.0.0.0:*         users:(("docker-proxy",pid=2100,fd=4))
tcp   LISTEN 0      511    [::]:8080          [::]:*            users:(("docker-proxy",pid=2108,fd=4))
tcp   LISTEN 0      128    127.0.0.1:5432     0.0.0.0:*         users:(("postgres",pid=902,fd=6),("postgres",pid=901,fd=6))
tcp   LISTEN 0      128    [::1]:6379         [::]:*            users:(("redis-server",pid=1100,fd=7))
udp   UNCONN 0      0      127.0.0.53%lo:53   0.0.0.0:*         users:(("systemd-resolve",pid=412,fd=13))
tcp   LISTEN 0      128    192.168.1.10:9090  0.0.0.0:*         users:(("prometheus",pid=1500,fd=8))
__HD_PS__
412\tsystemd-resolve\t/lib/systemd/systemd-resolved
512\troot\tsshd: /usr/sbin/sshd -D
901\tpostgres\t/usr/lib/postgresql/16/bin/postgres -D /var/lib/postgresql/16/main
1100\tredis\t/usr/bin/redis-server ::1:6379
1500\tprom\t/usr/local/bin/prometheus --web.listen-address=192.168.1.10:9090
2100\troot\t/usr/bin/docker-proxy -proto tcp -host-ip 0.0.0.0 -host-port 8080
2108\troot\t/usr/bin/docker-proxy -proto tcp -host-ip :: -host-port 8080
''';

        final dockerService = _FakeDockerContainerService([
          DockerContainer(
            id: 'abc123456789',
            name: 'web-nginx',
            image: 'nginx:alpine',
            status: 'Up 2 hours',
            state: 'running',
            ports: ['0.0.0.0:8080->80/tcp', ':::8080->80/tcp'],
          ),
          DockerContainer(
            id: 'stopped999',
            name: 'old-app',
            image: 'busybox',
            status: 'Exited',
            state: 'exited',
            ports: ['0.0.0.0:22->22/tcp'],
          ),
        ]);

        final service = PortService(
          _FakeSshRepository(sample),
          dockerContainerService: dockerService,
        );
        final snapshot = await service.listListeningPorts(_FakeSshSession());

        expect(snapshot.source, 'ss');
        expect(snapshot.isRoot, isTrue);
        expect(snapshot.usedSudo, isFalse);
        expect(snapshot.processVisibilityLimited, isFalse);
        expect(snapshot.dockerEnriched, isTrue);
        expect(dockerService.callCount, 1);
        expect(snapshot.items.length, 7);

        // Sorted by port ascending: 22, 53, 5432, 6379, 8080 (v4), 8080 (v6), 9090
        expect(snapshot.items.map((e) => e.port).toList(), [
          22,
          53,
          5432,
          6379,
          8080,
          8080,
          9090,
        ]);

        final sshPort = snapshot.items[0];
        expect(sshPort.protocol, 'tcp');
        expect(sshPort.ipVersion, 4);
        expect(sshPort.exposure, PortExposure.all);
        expect(sshPort.pid, 512);
        expect(sshPort.user, 'root');
        expect(sshPort.dockerContainer, isNull);

        final dnsPort = snapshot.items[1];
        expect(dnsPort.protocol, 'udp');
        expect(dnsPort.address, '127.0.0.53');
        expect(dnsPort.exposure, PortExposure.loopback);
        expect(dnsPort.pid, 412);

        final pgPort = snapshot.items[2];
        // Picks lowest PID (901) deterministically from multi-pid ss entry.
        expect(pgPort.pid, 901);
        expect(pgPort.user, 'postgres');
        expect(pgPort.command, contains('/usr/lib/postgresql/16/bin/postgres'));

        final redisPort = snapshot.items[3];
        expect(redisPort.ipVersion, 6);
        expect(redisPort.address, '::1');
        expect(redisPort.exposure, PortExposure.loopback);

        final dockerV4 = snapshot.items[4];
        expect(dockerV4.dockerContainer?.name, 'web-nginx');
        expect(dockerV4.dockerContainer?.containerPort, 80);

        final dockerV6 = snapshot.items[5];
        expect(dockerV6.ipVersion, 6);
        expect(dockerV6.address, '::');
        expect(dockerV6.dockerContainer?.name, 'web-nginx');
        expect(dockerV6.dockerContainer?.containerPort, 80);

        final promPort = snapshot.items[6];
        expect(promPort.address, '192.168.1.10');
        expect(promPort.exposure, PortExposure.specific);
      },
    );

    test(
      'parses netstat fallback and flags processVisibilityLimited for non-root',
      () async {
        const sample = '''
__HD_META__
uid=1000
used_sudo=0
has_docker_sock=0
source=netstat
__HD_PORTS__
Active Internet connections (only servers)
Proto Recv-Q Send-Q Local Address           Foreign Address         State       PID/Program name
tcp        0      0 0.0.0.0:22              0.0.0.0:*               LISTEN      -
tcp6       0      0 :::3000                 :::*                    LISTEN      2245/node
udp        0      0 127.0.0.1:5353          0.0.0.0:*                           -
__HD_PS__
2245\tappuser\tnode /srv/app/index.js
''';

        final dockerService = _FakeDockerContainerService([]);
        final service = PortService(
          _FakeSshRepository(sample),
          dockerContainerService: dockerService,
        );
        final snapshot = await service.listListeningPorts(_FakeSshSession());

        expect(snapshot.source, 'netstat');
        expect(snapshot.isRoot, isFalse);
        expect(snapshot.usedSudo, isFalse);
        expect(snapshot.processVisibilityLimited, isTrue);
        expect(snapshot.dockerEnriched, isFalse);
        // Must not attempt Docker lookup when /var/run/docker.sock is absent.
        expect(dockerService.callCount, 0);

        expect(snapshot.items.length, 3);
        expect(snapshot.items[0].port, 22);
        expect(snapshot.items[0].pid, isNull);
        expect(snapshot.items[1].port, 3000);
        expect(snapshot.items[1].ipVersion, 6);
        expect(snapshot.items[1].address, '::');
        expect(snapshot.items[1].pid, 2245);
        expect(snapshot.items[1].processName, 'node');
        expect(snapshot.items[1].user, 'appuser');
        expect(snapshot.items[2].protocol, 'udp');
        expect(snapshot.items[2].port, 5353);
      },
    );

    test('gracefully continues when Docker lookup fails', () async {
      const sample = '''
__HD_META__
uid=1000
used_sudo=1
has_docker_sock=1
source=ss
__HD_PORTS__
tcp LISTEN 0 128 127.0.0.1:8080 0.0.0.0:* users:(("dart",pid=77,fd=5))
__HD_PS__
77\tfoliage\tdart run bin/server.dart
''';
      final dockerService = _FakeDockerContainerService([], shouldThrow: true);
      final service = PortService(
        _FakeSshRepository(sample),
        dockerContainerService: dockerService,
      );
      final snapshot = await service.listListeningPorts(_FakeSshSession());

      expect(snapshot.usedSudo, isTrue);
      expect(snapshot.dockerEnriched, isFalse);
      expect(snapshot.processVisibilityLimited, isFalse);
      expect(snapshot.items.length, 1);
      expect(snapshot.items.first.pid, 77);
    });

    test('throws clear error when neither ss nor netstat is available', () {
      const sample = '''
__HD_META__
uid=0
used_sudo=0
has_docker_sock=0
source=none
__HD_PORTS__
__HD_PS__
''';
      expect(
        () => PortService.parseRawOutput(sample),
        throwsA(isA<StateError>()),
      );
    });

    test('classifies IPv4-mapped IPv6 addresses accurately', () {
      expect(
        PortService.classifyExposure('::ffff:127.0.0.1'),
        PortExposure.loopback,
      );
      expect(PortService.classifyExposure('::ffff:0.0.0.0'), PortExposure.all);
      expect(
        PortService.classifyExposure('::ffff:10.0.0.8'),
        PortExposure.specific,
      );
    });
  });
}
