import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:dartssh2/dartssh2.dart';

import 'ssh_connection_handle.dart';
import 'ssh_operation_limiter.dart';

class SshSession implements SshConnectionHandle {
  final String id;
  @override
  final String connectionId;
  @override
  final SSHClient client;
  final SSHSession? shell;
  @override
  final SshOperationLimiter operationLimiter;
  final StreamController<String> _outputController;
  final _shellOutputSubscriptions = <StreamSubscription<Uint8List>>[];
  SftpClient? _sftpClient;
  Future<SftpClient>? _sftpInitFuture;
  bool _isClosed = false;

  Stream<String> get output => _outputController.stream;
  StreamController<String> get outputController => _outputController;

  @override
  Future<SshOperationPermit> acquireOperation() {
    return operationLimiter.acquire();
  }

  @override
  Future<T> runOperation<T>(FutureOr<T> Function() action) {
    return operationLimiter.run(action);
  }

  Future<SftpClient> sftp() async {
    if (_sftpClient != null) return _sftpClient!;

    if (_sftpInitFuture != null) {
      return _sftpInitFuture!;
    }

    _sftpInitFuture = runOperation(client.sftp);
    try {
      _sftpClient = await _sftpInitFuture;
      return _sftpClient!;
    } catch (e) {
      _sftpInitFuture = null;
      rethrow;
    }
  }

  SshSession({
    required this.id,
    required this.connectionId,
    required this.client,
    SshOperationLimiter? operationLimiter,
    this.shell,
    StreamController<String>? outputController,
    void Function()? onShellOutput,
  }) : operationLimiter =
           operationLimiter ?? SshOperationLimiter(maxConcurrentOperations: 4),
       _outputController = outputController ?? StreamController.broadcast() {
    final shell = this.shell;
    if (shell == null) return;

    void forwardOutput(Uint8List data) {
      if (_isClosed || _outputController.isClosed) return;
      onShellOutput?.call();
      _outputController.add(utf8.decode(data));
    }

    _shellOutputSubscriptions.add(shell.stdout.listen(forwardOutput));
    _shellOutputSubscriptions.add(shell.stderr.listen(forwardOutput));
  }

  Future<void> close() async {
    if (_isClosed) {
      return;
    }

    _isClosed = true;
    try {
      // Closing the shell does not flush already queued output callbacks.
      await Future.wait(_shellOutputSubscriptions.map((sub) => sub.cancel()));
    } finally {
      _shellOutputSubscriptions.clear();
      try {
        _sftpClient?.close();
        shell?.close();
        // Do not close the client; it may be shared across sessions.
      } finally {
        if (!_outputController.isClosed) {
          await _outputController.close();
        }
      }
    }
  }
}
