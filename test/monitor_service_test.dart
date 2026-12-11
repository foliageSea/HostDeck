import 'dart:async';
import 'dart:typed_data';
import 'package:test/test.dart';
import 'package:host_deck/server/core/ssh/ssh_operation_limiter.dart';
import 'package:host_deck/server/core/ssh/ssh_repository.dart';
import 'package:host_deck/server/core/ssh/ssh_connection_handle.dart';
import 'package:host_deck/server/core/ssh/ssh_session.dart';
import 'package:host_deck/server/features/files/file_item.dart';
import 'package:host_deck/server/features/system/monitor_service.dart';
import 'package:dartssh2/dartssh2.dart';

// Manual Mock
class MockSshRepository implements SshRepository {
  int _callCount = 0;

  @override
  Future<Uint8List> execBytes(
    SshOperationContext session,
    String command,
  ) async {
    return Uint8List.fromList((await exec(session, command)).codeUnits);
  }

  @override
  Future<String> getHomeDirectory(SshSession session) =>
      throw UnimplementedError();

  @override
  Future<int> getDirectorySize(SshSession session, String path) =>
      throw UnimplementedError();

  @override
  Future<String> exec(SshOperationContext session, String command) async {
    if (command.contains('grep Mem')) {
      return "Mem:           8000        4000         480          18        3627        3829";
    }
    if (command.contains('df -P -k')) {
      return """Filesystem     1024-blocks      Used Available Capacity Mounted on
/dev/sda1         41023488  18421920  20502384      45% /
/dev/sdb1        102687672  12345678  85142216      13% /data
tmpfs              3984880         0   3984880       0% /dev/shm
/dev/loop0           56704     56704         0     100% /snap/core20/1974
overlay           41023488  18421920  20502384      45% /var/lib/docker/overlay2/abc
""";
    }
    if (command.trim() == 'uptime') {
      return " 13:22:01 up 1 day,  3:10,  1 user,  load average: 0.50, 0.05, 0.01";
    }
    if (command.contains('top')) {
      return "%Cpu(s):  0.3 us,  0.3 sy,  0.0 ni, 99.3 id,  0.0 wa,  0.0 hi,  0.0 si,  0.0 st";
    }
    if (command.contains('/proc/net/dev')) {
      _callCount++;
      // Simulate increasing traffic
      // 1st call: rx=1000, tx=1000
      // 2nd call: rx=2000, tx=3000
      final rx = 1000 * _callCount;
      final tx = 1000 + (2000 * (_callCount - 1)); // 1000, 3000, ...
      return """
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 6445690   76906    0    0    0     0          0         0  6445690   76906    0    0    0     0       0          0
  eth0: $rx 1446736    0    0    0     0          0         0 $tx 1034567    0    0    0     0       0          0
""";
    }
    if (command.contains("printf 'hostname=%s")) {
      return """
hostname=software-order-1
distribution=Ubuntu 22.04.3 LTS
kernel=5.15.0-179-generic
architecture=x86_64
hostAddress=192.168.0.221
bootTime=2026-05-26 16:26:13
uptime=2 weeks, 1 day, 3 hours, 12 minutes
uptimeSeconds=1307520
""";
    }
    return "";
  }

  @override
  Future<List<FileItem>> listFiles(SshSession session, String path) =>
      throw UnimplementedError();
  @override
  Future<Stream<Uint8List>> readFileStream(SshSession session, String path) =>
      throw UnimplementedError();
  @override
  Future<void> writeFileStream(
    SshOperationContext session,
    String path,
    Stream<List<int>> content, {
    void Function(int bytes)? onProgress,
    Duration? idleTimeout,
  }) => throw UnimplementedError();
  @override
  Future<void> rename(SshSession session, String oldPath, String newPath) =>
      throw UnimplementedError();
  @override
  Future<void> mkdir(SshSession session, String path) =>
      throw UnimplementedError();
  @override
  Future<void> chmod(
    SshSession session,
    String path,
    String mode, {
    bool recursive = false,
  }) => throw UnimplementedError();
  @override
  Future<void> copy(SshSession session, String source, String target) =>
      throw UnimplementedError();
  @override
  Future<void> extract(
    SshSession session,
    String archivePath,
    String targetPath,
  ) => throw UnimplementedError();
  @override
  Future<Stream<Uint8List>> downloadBatch(
    SshSession session,
    List<String> paths,
  ) => throw UnimplementedError();
  @override
  Future<void> delete(SshSession session, String path) =>
      throw UnimplementedError();
  @override
  void resize(SshSession session, int width, int height) {}
  @override
  void writeToShell(SshSession session, String data) {}

  @override
  Future<SshExecResult> execWithResult(
    SshOperationContext _,
    String command, {
    String? cwd,
    int? maxOutputBytes,
    Duration? timeout,
    String? stdin,
    bool login = true,
    Future<void>? cancellation,
    bool Function()? isCancelled,
  }) {
    // TODO: implement execWithResult
    throw UnimplementedError();
  }
}

class MockSshSession implements SshSession {
  @override
  String get id => 'test_id';
  @override
  String get connectionId => 'test_connection_id';
  @override
  SSHClient get client => throw UnimplementedError();
  @override
  SSHSession get shell => throw UnimplementedError();
  @override
  final SshOperationLimiter operationLimiter = SshOperationLimiter(
    maxConcurrentOperations: 4,
  );
  @override
  Stream<String> get output => Stream.empty();
  @override
  StreamController<String> get outputController => StreamController();
  @override
  Future<SftpClient> sftp() => throw UnimplementedError();
  @override
  Future<SshOperationPermit> acquireOperation() => operationLimiter.acquire();
  @override
  Future<T> runOperation<T>(FutureOr<T> Function() action) {
    return operationLimiter.run(action);
  }

  @override
  Future<void> close() async {}
}

void main() {
  test('MonitorService parses system status correctly', () async {
    final repo = MockSshRepository();
    final service = MonitorService(repo);
    final session = MockSshSession();

    final status = await service.getSystemStatus(session);

    expect(status.cpu, equals('0.50'));
    expect(status.ram.total, equals(8000));
    expect(status.ram.used, equals(4000));
    expect(status.disk, equals('45%'));
    expect(status.disks, hasLength(2));
    expect(status.disks[0].filesystem, equals('/dev/sda1'));
    expect(status.disks[0].mountpoint, equals('/'));
    expect(status.disks[0].total, equals(41023488));
    expect(status.disks[0].used, equals(18421920));
    expect(status.disks[0].available, equals(20502384));
    expect(status.disks[0].usagePercent, equals(45));
    expect(status.disks[1].mountpoint, equals('/data'));
    expect(status.disks[1].usagePercent, equals(13));
    expect(status.systemInfo?.hostname, equals('software-order-1'));
    expect(status.systemInfo?.distribution, equals('Ubuntu 22.04.3 LTS'));
    expect(status.systemInfo?.kernel, equals('5.15.0-179-generic'));
    expect(status.systemInfo?.architecture, equals('x86_64'));
    expect(status.systemInfo?.hostAddress, equals('192.168.0.221'));
    expect(status.systemInfo?.bootTime, equals('2026-05-26 16:26:13'));
    expect(
      status.systemInfo?.uptime,
      equals('2 weeks, 1 day, 3 hours, 12 minutes'),
    );
    expect(status.systemInfo?.uptimeSeconds, equals(1307520));
  });

  test('MonitorService calculates network speed', () async {
    final repo = MockSshRepository();
    final service = MonitorService(repo);
    final session = MockSshSession();

    // First call: initial snapshot
    var status = await service.getSystemStatus(session);
    expect(status.network, isNotNull);
    expect(status.network!.downloadSpeed, equals(0.0));
    expect(status.network!.uploadSpeed, equals(0.0));

    // Wait a bit to ensure non-zero duration
    await Future.delayed(const Duration(milliseconds: 100));

    // Second call
    // MockSshRepository increments rx by 1000, tx by 2000 per call
    status = await service.getSystemStatus(session);
    expect(status.network!.downloadSpeed, greaterThan(0));
    expect(status.network!.uploadSpeed, greaterThan(0));
  });
}
