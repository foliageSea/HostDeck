import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dartssh2/dartssh2.dart';
import 'package:shelf/shelf_io.dart' as shelf_io;
import 'package:test/test.dart';
import 'package:host_deck/server/core/ssh/ssh_service.dart';
import 'package:host_deck/server/features/system/session_status_ws_handler.dart';

void main() {
  test(
    'native transport closes the socket during SSH handshake cancellation',
    () async {
      final server = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      final accepted = Completer<Socket>();
      final closed = Completer<void>();
      final subscription = server.listen((socket) {
        accepted.complete(socket);
        socket.listen(
          (_) {},
          onDone: closed.complete,
          onError: closed.completeError,
        );
      });
      final service = SshService();
      final connection = service.connect(
        host: '127.0.0.1',
        port: server.port,
        username: 'user',
        requestId: 'native-cancellation',
      );
      final result = expectLater(
        connection,
        throwsA(isA<SshConnectionCancelled>()),
      );
      try {
        await accepted.future.timeout(const Duration(seconds: 5));
        await service.cancelConnect('native-cancellation');
        await result;
        await closed.future.timeout(const Duration(seconds: 5));
        expect(service.getRuntimeSnapshot()['totalClients'], 0);
      } finally {
        if (accepted.isCompleted) (await accepted.future).destroy();
        await subscription.cancel();
        await server.close();
      }
    },
  );

  test(
    'closing a shell cancels both output streams before closing it',
    () async {
      final shell = _FakeShell();
      final service = _serviceWithClient(_FakeSshClient(session: shell));
      final connectionId = await service.connect(
        host: 'example.com',
        port: 22,
        username: 'user',
      );
      addTearDown(() => service.disconnect(connectionId));
      final session = await service.createShell(
        connectionId,
        purpose: SshSessionPurpose.terminal,
      );
      final output = expectLater(
        session.output,
        emitsInOrder(['out', 'err', emitsDone]),
      );
      shell.stdoutController.add(Uint8List.fromList('out'.codeUnits));
      shell.stderrController.add(Uint8List.fromList('err'.codeUnits));
      await Future<void>.delayed(Duration.zero);

      // Queue chunks in both streams immediately before closing the session.
      shell.stdoutController.add(Uint8List.fromList('late out'.codeUnits));
      shell.stderrController.add(Uint8List.fromList('late err'.codeUnits));
      await service.closeSession(session.id);
      await output;

      expect(shell.hadOutputListenersAtClose, isFalse);
      expect(service.getSession(session.id), isNull);
    },
  );

  test('default algorithms prefer AES-128-CTR for bulk transfers', () {
    expect(SshService.defaultAlgorithms.cipher.first, SSHCipherType.aes128ctr);
    expect(SshService.defaultAlgorithms.cipher[1], SSHCipherType.aes256ctr);
  });

  test('default algorithms retain all modern cipher fallbacks', () {
    expect(
      SshService.defaultAlgorithms.cipher,
      unorderedEquals(const SSHAlgorithms().cipher),
    );
  });

  test('default algorithms preserve secure KEX, host key and MAC defaults', () {
    const defaults = SSHAlgorithms();

    expect(SshService.defaultAlgorithms.kex, defaults.kex);
    expect(SshService.defaultAlgorithms.hostkey, defaults.hostkey);
    expect(SshService.defaultAlgorithms.mac, defaults.mac);
  });

  test(
    'disconnecting an unknown connection preserves an empty runtime snapshot',
    () async {
      final service = SshService();

      await service.disconnect('missing-connection');

      expect(service.getRuntimeSnapshot(), {
        'totalClients': 0,
        'totalSessions': 0,
        'clients': <Map<String, dynamic>>[],
        'sessions': <Map<String, dynamic>>[],
      });
    },
  );

  test('authentication failure closes the SSH client', () async {
    final client = _FakeSshClient(
      authenticationError: StateError('authentication failed'),
    );
    final service = _serviceWithClient(client);

    await expectLater(
      service.connect(host: 'example.com', port: 22, username: 'user'),
      throwsStateError,
    );

    expect(client.closeCount, 1);
    expect(service.getRuntimeSnapshot()['totalClients'], 0);
  });

  test('leases track attached channels until released', () async {
    final client = _FakeSshClient();
    final service = _serviceWithClient(client);
    final connectionId = await service.connect(
      host: 'example.com',
      port: 22,
      username: 'user',
    );

    expect(service.leaseCount(connectionId), 0);
    service.attachLease(connectionId, 'status-ws-1');
    service.attachLease(connectionId, 'terminal-ws-1');
    expect(service.leaseCount(connectionId), 2);
    expect(service.lastActivityAt(connectionId), isNotNull);

    service.detachLease(connectionId, 'status-ws-1');
    expect(service.leaseCount(connectionId), 1);
    service.detachLease(connectionId, 'terminal-ws-1');
    expect(service.leaseCount(connectionId), 0);

    await service.disconnect(connectionId);
    expect(service.leaseCount(connectionId), 0);
  });

  test('cancels before the connection request arrives', () async {
    var called = false;
    final service = SshService(
      socketConnector: (_, _) async {
        called = true;
        return _FakeSshSocket();
      },
    );
    await service.cancelConnect('cancel-before-connect');
    await expectLater(
      service.connect(
        host: 'example.com',
        port: 22,
        username: 'user',
        requestId: 'cancel-before-connect',
      ),
      throwsA(isA<SshConnectionCancelled>()),
    );
    expect(called, isFalse);
  });

  test('cancels pending transport and destroys a late socket', () async {
    final pending = Completer<SSHSocket>();
    final socket = _FakeSshSocket();
    final service = SshService(socketConnector: (_, _) => pending.future);
    final connection = service.connect(
      host: 'example.com',
      port: 22,
      username: 'user',
      requestId: 'pending-transport',
    );
    final result = expectLater(
      connection,
      throwsA(isA<SshConnectionCancelled>()),
    );
    await service.cancelConnect('pending-transport');
    await result;
    pending.complete(socket);
    await Future<void>.delayed(Duration.zero);
    expect(socket.destroyCount, 1);
    expect(service.getRuntimeSnapshot()['totalClients'], 0);
  });

  test('cancels authentication and allows a new connection', () async {
    final authentication = Completer<void>();
    final client = _FakeSshClient(authentication: authentication.future);
    final socket = _FakeSshSocket();
    final started = Completer<void>();
    final service = SshService(
      socketConnector: (_, _) async => socket,
      clientFactory: (_, {required username, password, privateKey}) {
        if (!started.isCompleted) started.complete();
        return client;
      },
    );
    final connection = service.connect(
      host: 'example.com',
      port: 22,
      username: 'user',
      requestId: 'pending-authentication',
    );
    final result = expectLater(
      connection,
      throwsA(isA<SshConnectionCancelled>()),
    );
    await started.future;
    await service.cancelConnect('pending-authentication');
    await service.cancelConnect('pending-authentication');
    await result;
    expect(client.closeCount, 1);
    expect(socket.destroyCount, 1);
    authentication.complete();
    await Future<void>.delayed(Duration.zero);
    expect(service.getRuntimeSnapshot()['totalClients'], 0);

    final retryService = _serviceWithClient(_FakeSshClient());
    final retryId = await retryService.connect(
      host: 'example.com',
      port: 22,
      username: 'user',
      requestId: 'new-request',
    );
    await retryService.cancelConnect('new-request');
    expect(retryService.getConnectionMetadata(retryId), isNull);
  });

  test('attaching a lease to an unknown connection is ignored', () {
    final service = SshService();

    service.attachLease('missing-connection', 'lease');
    service.detachLease('missing-connection', 'lease');

    expect(service.leaseCount('missing-connection'), 0);
  });

  test('active disconnect notifies listeners only once', () async {
    final client = _FakeSshClient();
    final service = _serviceWithClient(client);
    var notificationCount = 0;
    service.addDisconnectListener((_) => notificationCount++);
    final connectionId = await service.connect(
      host: 'example.com',
      port: 22,
      username: 'user',
    );

    await service.disconnect(connectionId);
    await Future<void>.delayed(Duration.zero);

    expect(client.closeCount, 1);
    expect(notificationCount, 1);
    expect(service.getRuntimeSnapshot()['totalClients'], 0);
    final info = service.getDisconnectInfo(connectionId);
    expect(info, isNotNull);
    expect(info!.reason, SshDisconnectReason.manual);
    expect(info.isExpected, isTrue);
  });

  test('records clientError with detail when client.done fails', () async {
    final client = _FakeSshClient();
    final service = _serviceWithClient(client);
    final disconnected = Completer<String>();
    service.addDisconnectListener(disconnected.complete);

    final connectionId = await service.connect(
      host: 'example.com',
      port: 22,
      username: 'user',
    );

    client.failDone(StateError('rekey failed'));
    await disconnected.future.timeout(const Duration(seconds: 2));

    final info = service.getDisconnectInfo(connectionId);
    expect(info, isNotNull);
    expect(info!.reason, SshDisconnectReason.clientError);
    expect(info.detail, contains('rekey failed'));
    expect(info.isExpected, isFalse);
  });

  test(
    'records socketError when transport stream errors before client.done',
    () async {
      final socket = _StreamSshSocket();
      late _FakeSshClient client;
      client = _FakeSshClient();
      final service = SshService(
        socketConnector: (_, _) async => socket,
        clientFactory:
            (trackedSocket, {required username, password, privateKey}) {
              trackedSocket.stream.listen(
                (_) {},
                onError: (_) => client.completeDone(),
                onDone: client.completeDone,
              );
              return client;
            },
      );
      final disconnected = Completer<String>();
      service.addDisconnectListener(disconnected.complete);

      final connectionId = await service.connect(
        host: 'example.com',
        port: 22,
        username: 'user',
      );

      socket.controller.addError(
        const SocketException('Connection reset by peer'),
      );
      await disconnected.future.timeout(const Duration(seconds: 2));

      final info = service.getDisconnectInfo(connectionId);
      expect(info, isNotNull);
      expect(info!.reason, SshDisconnectReason.socketError);
      expect(info.detail, contains('Connection reset by peer'));
    },
  );

  test('prefers clientError detail over generic socketClosed EOF', () async {
    final socket = _StreamSshSocket();
    final client = _FakeSshClient();
    final service = SshService(
      socketConnector: (_, _) async => socket,
      clientFactory:
          (trackedSocket, {required username, password, privateKey}) {
            trackedSocket.stream.listen(
              (_) {},
              onDone: () =>
                  client.failDone(StateError('unexpected EOF during kex')),
            );
            return client;
          },
    );
    final disconnected = Completer<String>();
    service.addDisconnectListener(disconnected.complete);

    final connectionId = await service.connect(
      host: 'example.com',
      port: 22,
      username: 'user',
    );

    await socket.controller.close();
    await disconnected.future.timeout(const Duration(seconds: 2));

    final info = service.getDisconnectInfo(connectionId);
    expect(info, isNotNull);
    expect(info!.reason, SshDisconnectReason.clientError);
    expect(info.detail, contains('unexpected EOF during kex'));
  });

  test(
    'SessionStatusWsHandler sends disconnect reason on live drop and late reconnect',
    () async {
      final client = _FakeSshClient();
      final service = _serviceWithClient(client);
      final handler = SessionStatusWsHandler(service).handler;
      final server = await shelf_io.serve(
        handler,
        InternetAddress.loopbackIPv4,
        0,
      );
      addTearDown(server.close);

      final connectionId = await service.connect(
        host: 'example.com',
        port: 22,
        username: 'user',
      );

      final ws = await WebSocket.connect(
        'ws://127.0.0.1:${server.port}/api/ws/session?connectionId=$connectionId',
      );
      final firstMessage = Completer<Map<String, dynamic>>();
      final wsDone = Completer<void>();
      ws.listen((event) {
        if (event is String && !firstMessage.isCompleted) {
          firstMessage.complete(jsonDecode(event) as Map<String, dynamic>);
        }
      }, onDone: wsDone.complete);

      client.failDone(StateError('transport broken'));
      final payload = await firstMessage.future.timeout(
        const Duration(seconds: 2),
      );
      await wsDone.future.timeout(const Duration(seconds: 2));
      expect(ws.closeCode, 4011);
      expect(payload['status'], 'disconnected');
      expect(payload['reason'], 'clientError');
      expect(payload['detail'], contains('transport broken'));

      // Reconnecting status WS after disconnect still receives the recorded reason before 4004.
      final lateWs = await WebSocket.connect(
        'ws://127.0.0.1:${server.port}/api/ws/session?connectionId=$connectionId',
      );
      final lateMessage = Completer<Map<String, dynamic>>();
      final lateDone = Completer<void>();
      lateWs.listen((event) {
        if (event is String && !lateMessage.isCompleted) {
          lateMessage.complete(jsonDecode(event) as Map<String, dynamic>);
        }
      }, onDone: lateDone.complete);

      final latePayload = await lateMessage.future.timeout(
        const Duration(seconds: 2),
      );
      await lateDone.future.timeout(const Duration(seconds: 2));
      expect(latePayload['status'], 'disconnected');
      expect(latePayload['reason'], 'clientError');
      expect(lateWs.closeCode, 4004);
    },
  );
}

SshService _serviceWithClient(_FakeSshClient client) {
  return SshService(
    socketConnector: (_, _) async => _FakeSshSocket(),
    clientFactory: (_, {required username, password, privateKey}) => client,
  );
}

class _FakeSshSocket implements SSHSocket {
  int destroyCount = 0;

  @override
  void destroy() => destroyCount++;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeSshClient implements SSHClient {
  final Object? authenticationError;
  final Future<void>? authentication;
  final Completer<void> _done = Completer<void>();
  bool _isClosed = false;
  int closeCount = 0;

  final SSHSession? session;

  _FakeSshClient({this.authenticationError, this.authentication, this.session});

  @override
  Future<SSHSession> shell({
    SSHPtyConfig? pty = const SSHPtyConfig(),
    SSHX11Config? x11,
    Map<String, String>? environment,
  }) async => session!;

  @override
  Future<void> get authenticated =>
      authentication ??
      (authenticationError == null
          ? Future.value()
          : Future.error(authenticationError!));

  @override
  Future<void> get done => _done.future;

  @override
  bool get isClosed => _isClosed;

  @override
  Future<void> close() async {
    closeCount++;
    _isClosed = true;
    completeDone();
  }

  void completeDone() {
    _isClosed = true;
    if (!_done.isCompleted) {
      _done.complete();
    }
  }

  void failDone(Object error) {
    _isClosed = true;
    if (!_done.isCompleted) {
      _done.completeError(error);
    }
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _StreamSshSocket implements SSHSocket {
  final controller = StreamController<Uint8List>();
  int destroyCount = 0;

  @override
  Stream<Uint8List> get stream => controller.stream;

  @override
  void destroy() {
    destroyCount++;
    if (!controller.isClosed) {
      unawaited(controller.close());
    }
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeShell implements SSHSession {
  final stdoutController = StreamController<Uint8List>();
  final stderrController = StreamController<Uint8List>();
  bool? hadOutputListenersAtClose;

  @override
  Stream<Uint8List> get stdout => stdoutController.stream;

  @override
  Stream<Uint8List> get stderr => stderrController.stream;

  @override
  void close() {
    hadOutputListenersAtClose =
        stdoutController.hasListener || stderrController.hasListener;
    unawaited(stdoutController.close());
    unawaited(stderrController.close());
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
