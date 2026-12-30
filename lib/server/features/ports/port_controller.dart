import 'package:shelf/shelf.dart';

import 'package:host_deck/server/core/http/result.dart';
import 'package:host_deck/server/core/ssh/shared_ssh_session_resolver.dart';
import 'package:host_deck/server/core/ssh/ssh_service.dart';
import 'package:host_deck/server/core/ssh/ssh_session.dart';
import 'package:host_deck/server/features/ports/port_service.dart';

class PortController {
  final SshService _sshService;
  final PortService _portService;
  final SharedSshSessionResolver _sessionResolver;

  PortController(this._sshService, this._portService)
    : _sessionResolver = SharedSshSessionResolver(
        _sshService,
        type: SharedSshSessionType.sftp,
        purpose: SshSessionPurpose.portInspection,
      );

  Future<Response> list(Request request) async {
    return _withSession(request, (session) async {
      try {
        final snapshot = await _portService.listListeningPorts(session);
        return Result.ok(snapshot.toJson());
      } catch (e) {
        return Result.fail(500, e.toString());
      }
    });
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
