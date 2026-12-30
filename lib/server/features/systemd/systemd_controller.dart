import 'dart:async';
import 'dart:convert';

import 'package:shelf/shelf.dart';

import 'package:host_deck/server/core/http/result.dart';
import 'package:host_deck/server/core/http/server_sent_event.dart';
import 'package:host_deck/server/core/ssh/shared_ssh_session_resolver.dart';
import 'package:host_deck/server/core/ssh/ssh_service.dart';
import 'package:host_deck/server/core/ssh/ssh_session.dart';
import 'package:host_deck/server/features/systemd/systemd_service.dart';
import 'package:host_deck/server/features/systemd/systemd_service_models.dart';

class SystemdController {
  final SshService _sshService;
  final SystemdService _systemdService;
  final SharedSshSessionResolver _sessionResolver;

  SystemdController(this._sshService, this._systemdService)
    : _sessionResolver = SharedSshSessionResolver(
        _sshService,
        type: SharedSshSessionType.sftp,
        purpose: SshSessionPurpose.systemd,
      );

  Future<Response> list(Request request) async {
    return _withSession(request, (session) async {
      try {
        final scope = SystemdService.parseScope(
          request.url.queryParameters['scope'],
        );
        final snapshot = await _systemdService.listServices(
          session,
          scope: scope,
        );
        return Result.ok(snapshot.toJson());
      } on ArgumentError catch (e) {
        return Result.fail(400, e.message?.toString() ?? e.toString());
      } catch (e) {
        return Result.fail(500, e.toString());
      }
    });
  }

  Future<Response> detail(Request request, String unit) async {
    return _withSession(request, (session) async {
      try {
        final scope = SystemdService.parseScope(
          request.url.queryParameters['scope'],
        );
        final info = await _systemdService.getServiceDetail(
          session,
          Uri.decodeComponent(unit),
          scope: scope,
        );
        return Result.ok(info.toJson());
      } on ArgumentError catch (e) {
        return Result.fail(400, e.message?.toString() ?? e.toString());
      } catch (e) {
        return Result.fail(500, e.toString());
      }
    });
  }

  Future<Response> action(Request request, String unit) async {
    return _withSession(request, (session) async {
      try {
        final scope = SystemdService.parseScope(
          request.url.queryParameters['scope'],
        );
        final payload = jsonDecode(await request.readAsString());
        if (payload is! Map<String, dynamic>) {
          return Result.fail(400, '无效的请求体。');
        }
        final action = payload['action']?.toString() ?? '';
        final updated = await _systemdService.performAction(
          session,
          Uri.decodeComponent(unit),
          action,
          scope: scope,
        );
        return Result.ok(updated.toJson());
      } on FormatException catch (e) {
        return Result.fail(400, e.message);
      } on ArgumentError catch (e) {
        return Result.fail(400, e.message?.toString() ?? e.toString());
      } catch (e) {
        return Result.fail(500, e.toString());
      }
    });
  }

  Future<Response> daemonReload(Request request) async {
    return _withSession(request, (session) async {
      try {
        final scope = SystemdService.parseScope(
          request.url.queryParameters['scope'],
        );
        await _systemdService.daemonReload(session, scope: scope);
        return Result.ok({'success': true});
      } on ArgumentError catch (e) {
        return Result.fail(400, e.message?.toString() ?? e.toString());
      } catch (e) {
        return Result.fail(500, e.toString());
      }
    });
  }

  Future<Response> readUnitFile(Request request, String unit) async {
    return _withSession(request, (session) async {
      try {
        final scope = SystemdService.parseScope(
          request.url.queryParameters['scope'],
        );
        final file = await _systemdService.readUnitFile(
          session,
          Uri.decodeComponent(unit),
          scope: scope,
        );
        return Result.ok(file.toJson());
      } on ArgumentError catch (e) {
        return Result.fail(400, e.message?.toString() ?? e.toString());
      } catch (e) {
        return Result.fail(500, e.toString());
      }
    });
  }

  Future<Response> saveUnitFile(Request request, String unit) async {
    return _withSession(request, (session) async {
      try {
        final scope = SystemdService.parseScope(
          request.url.queryParameters['scope'],
        );
        final payload = jsonDecode(await request.readAsString());
        if (payload is! Map<String, dynamic>) {
          return Result.fail(400, '无效的请求体。');
        }
        final content = payload['content']?.toString() ?? '';
        final reload = payload['daemonReload'] != false;
        final saved = await _systemdService.saveUnitFile(
          session,
          Uri.decodeComponent(unit),
          content,
          scope: scope,
          reload: reload,
        );
        return Result.ok(saved.toJson());
      } on FormatException catch (e) {
        return Result.fail(400, e.message);
      } on ArgumentError catch (e) {
        return Result.fail(400, e.message?.toString() ?? e.toString());
      } catch (e) {
        return Result.fail(500, e.toString());
      }
    });
  }

  Future<Response> logs(Request request, String unit) async {
    return _withSession(request, (session) async {
      try {
        final scope = SystemdService.parseScope(
          request.url.queryParameters['scope'],
        );
        final lines =
            int.tryParse(request.url.queryParameters['lines'] ?? '') ?? 200;
        final priority = request.url.queryParameters['priority'];
        final snapshot = await _systemdService.getLogs(
          session,
          Uri.decodeComponent(unit),
          scope: scope,
          lines: lines,
          priority: priority,
        );
        return Result.ok(snapshot.toJson());
      } on ArgumentError catch (e) {
        return Result.fail(400, e.message?.toString() ?? e.toString());
      } catch (e) {
        return Result.fail(500, e.toString());
      }
    });
  }

  Future<Response> streamLogs(Request request, String unit) async {
    final connectionId = request.url.queryParameters['connectionId'];
    if (connectionId == null || connectionId.isEmpty) {
      return Response(
        400,
        body: jsonEncode({'message': 'Missing connectionId'}),
        headers: const {'content-type': 'application/json; charset=utf-8'},
      );
    }
    if (_sshService.getClient(connectionId) == null) {
      return Response(
        404,
        body: jsonEncode({'message': 'Connection not found'}),
        headers: const {'content-type': 'application/json; charset=utf-8'},
      );
    }

    late final SystemdScope scope;
    late final String decodedUnit;
    late final String? priority;
    final lines =
        int.tryParse(request.url.queryParameters['lines'] ?? '') ?? 100;
    try {
      scope = SystemdService.parseScope(request.url.queryParameters['scope']);
      decodedUnit = SystemdService.validateUnitName(Uri.decodeComponent(unit));
      priority = SystemdService.validatePriority(
        request.url.queryParameters['priority'],
      );
    } on ArgumentError catch (e) {
      return Response(
        400,
        body: jsonEncode({'message': e.message?.toString() ?? e.toString()}),
        headers: const {'content-type': 'application/json; charset=utf-8'},
      );
    }

    final session = await _sessionResolver.createForConnection(connectionId);
    late final StreamController<List<int>> controller;
    StreamSubscription<SystemdLogStreamEvent>? subscription;
    Timer? heartbeat;

    Future<void> cleanup({bool closeController = false}) async {
      heartbeat?.cancel();
      heartbeat = null;
      await subscription?.cancel();
      subscription = null;
      if (closeController && !controller.isClosed) {
        await controller.close();
      }
    }

    controller = StreamController<List<int>>(
      onListen: () {
        controller.add(utf8.encode(': ${' '.padRight(16 * 1024)}\n\n'));
        subscription = _systemdService
            .streamLogs(
              session,
              decodedUnit,
              scope: scope,
              lines: lines,
              priority: priority,
            )
            .listen(
              (event) {
                if (controller.isClosed) return;
                if (event.event == 'connected') {
                  controller.add(
                    encodeServerSentEvent('connected', {
                      'unit': decodedUnit,
                      'scope': scope.name,
                    }),
                  );
                } else if (event.event == 'log') {
                  controller.add(
                    encodeServerSentEvent('log', {'text': event.text}),
                  );
                } else if (event.event == 'done') {
                  controller.add(encodeServerSentEvent('done', {'ok': true}));
                } else if (event.event == 'error') {
                  controller.add(
                    encodeServerSentEvent('error', {'message': event.text}),
                  );
                }
              },
              onError: (Object error) {
                if (!controller.isClosed) {
                  controller.add(
                    encodeServerSentEvent('error', {
                      'message': error.toString(),
                    }),
                  );
                }
                cleanup(closeController: true);
              },
              onDone: () => cleanup(closeController: true),
              cancelOnError: true,
            );
        heartbeat = Timer.periodic(const Duration(seconds: 15), (_) {
          if (!controller.isClosed) {
            controller.add(utf8.encode(': heartbeat\n\n'));
          }
        });
      },
      onCancel: cleanup,
    );

    return Response.ok(
      controller.stream,
      headers: const {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'connection': 'keep-alive',
        'x-accel-buffering': 'no',
      },
      context: const {'shelf.io.buffer_output': false},
    );
  }

  Future<Response> closeSession(Request request) async {
    try {
      await _sessionResolver.closeFromRequest(request);
      return Result.ok({'success': true});
    } catch (error) {
      return _sessionResolver.errorResponse(error);
    }
  }

  Future<Response> _withSession(
    Request request,
    Future<Response> Function(SshSession session) action,
  ) async {
    final connectionId = request.url.queryParameters['connectionId'];
    if (connectionId == null || connectionId.isEmpty) {
      return Result.fail(400, 'Missing connectionId');
    }

    if (_sshService.getClient(connectionId) == null) {
      return Result.fail(404, 'Connection not found');
    }

    try {
      final session = await _sessionResolver.createForConnection(connectionId);
      return await action(session);
    } catch (e) {
      return Result.fail(500, e.toString());
    }
  }
}
