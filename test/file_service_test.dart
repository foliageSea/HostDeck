import 'dart:async';
import 'dart:convert';

import 'package:dartssh2/dartssh2.dart';
import 'package:test/test.dart';
import 'package:host_deck/server/core/ssh/ssh_operation_limiter.dart';
import 'package:host_deck/server/core/ssh/ssh_repository.dart';
import 'package:host_deck/server/core/ssh/ssh_session.dart';
import 'package:host_deck/server/features/files/file_service.dart';

class _RecordingSshRepository extends SshRepository {
  String? path;
  List<int>? writtenBytes;
  String homePath = '/home/alice';

  @override
  Future<String> getHomeDirectory(SshSession session) async => homePath;

  @override
  Future<void> writeFileStream(
    SshSession session,
    String path,
    Stream<List<int>> content, {
    void Function(int bytes)? onProgress,
    Duration? idleTimeout,
  }) async {
    this.path = path;
    writtenBytes = await content.expand((chunk) => chunk).toList();
  }
}

class _FakeSftpClient implements SftpClient {
  final String absoluteResult;

  _FakeSftpClient(this.absoluteResult);

  @override
  Future<String> absolute(String path) async {
    expect(path, '.');
    return absoluteResult;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeSshSession implements SshSession {
  final SftpClient? _sftpClient;

  _FakeSshSession([this._sftpClient]);

  @override
  SSHClient get client => throw UnimplementedError();

  @override
  String get connectionId => 'connection-1';

  @override
  String get id => 'session-1';

  @override
  final SshOperationLimiter operationLimiter = SshOperationLimiter(
    maxConcurrentOperations: 4,
  );

  @override
  Stream<String> get output => const Stream.empty();

  @override
  StreamController<String> get outputController => StreamController.broadcast();

  @override
  SSHSession? get shell => null;

  @override
  Future<SftpClient> sftp() async {
    final client = _sftpClient;
    if (client == null) {
      throw UnimplementedError();
    }
    return client;
  }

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
  test(
    'FileService forwards complete write content to the SSH repository',
    () async {
      final repository = _RecordingSshRepository();
      final service = FileService(repository);

      await service.writeFileStream(
        _FakeSshSession(),
        '/etc/hostdeck.conf',
        Stream.fromIterable([utf8.encode('enabled='), utf8.encode('true\n')]),
      );

      expect(repository.path, '/etc/hostdeck.conf');
      expect(utf8.decode(repository.writtenBytes!), 'enabled=true\n');
    },
  );

  test(
    'FileService forwards home directory lookup to SSH repository',
    () async {
      final repository = _RecordingSshRepository()..homePath = '/home/ubuntu';
      final service = FileService(repository);

      final home = await service.getHomeDirectory(_FakeSshSession());

      expect(home, '/home/ubuntu');
    },
  );

  test(
    'SshRepository normalizes SFTP home directory and falls back to root',
    () async {
      final repository = SshRepository();

      expect(
        await repository.getHomeDirectory(
          _FakeSshSession(_FakeSftpClient('/home/alice/')),
        ),
        '/home/alice',
      );
      expect(
        await repository.getHomeDirectory(_FakeSshSession(_FakeSftpClient(''))),
        '/',
      );
      expect(
        await repository.getHomeDirectory(
          _FakeSshSession(_FakeSftpClient('relative/path')),
        ),
        '/',
      );
    },
  );
}
