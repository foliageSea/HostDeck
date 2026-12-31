import 'dart:convert';

import 'package:shelf/shelf.dart';

import 'package:host_deck/server/core/http/result.dart';
import 'package:host_deck/server/core/ssh/shared_ssh_session_resolver.dart';
import 'package:host_deck/server/core/ssh/ssh_service.dart';
import 'package:host_deck/server/core/ssh/ssh_session.dart';
import 'package:host_deck/server/features/firewall/firewall_models.dart';
import 'package:host_deck/server/features/firewall/firewall_service.dart';

class FirewallController {
  final SshService _sshService;
  final FirewallService _firewallService;
  final SharedSshSessionResolver _sessionResolver;

  FirewallController(this._sshService, this._firewallService)
    : _sessionResolver = SharedSshSessionResolver(
        _sshService,
        type: SharedSshSessionType.sftp,
        purpose: SshSessionPurpose.firewall,
      );

  Future<Response> status(Request request) async {
    return _withSession(request, (session, sshPort) async {
      try {
        final zone = request.url.queryParameters['zone'];
        final snapshot = await _firewallService.getStatus(
          session,
          sshPort: sshPort,
          zone: zone,
        );
        return Result.ok(snapshot.toJson());
      } on ArgumentError catch (e) {
        return Result.fail(400, e.message?.toString() ?? e.toString());
      } catch (e) {
        return Result.fail(500, e.toString());
      }
    });
  }

  Future<Response> toggle(Request request) async {
    return _withSession(request, (session, sshPort) async {
      try {
        final payload = jsonDecode(await request.readAsString());
        if (payload is! Map<String, dynamic> || payload['enabled'] is! bool) {
          return Result.fail(400, '请提供有效的 enabled 布尔值。');
        }
        final enabled = payload['enabled'] as bool;
        final ensureSshAllowed = payload['ensureSshAllowed'] != false;
        final zone = payload['zone']?.toString();
        final snapshot = await _firewallService.setEnabled(
          session,
          enabled: enabled,
          ensureSshAllowed: ensureSshAllowed,
          sshPort: sshPort,
          zone: zone,
        );
        return Result.ok(snapshot.toJson());
      } on FormatException catch (e) {
        return Result.fail(400, e.message);
      } on ArgumentError catch (e) {
        return Result.fail(400, e.message?.toString() ?? e.toString());
      } catch (e) {
        return Result.fail(500, e.toString());
      }
    });
  }

  Future<Response> addRule(Request request) async {
    return _withSession(request, (session, sshPort) async {
      try {
        final payload = jsonDecode(await request.readAsString());
        if (payload is! Map<String, dynamic>) {
          return Result.fail(400, '无效的规则请求体。');
        }
        final input = FirewallRuleInput.fromJson(payload);
        final snapshot = await _firewallService.addRule(
          session,
          input,
          sshPort: sshPort,
        );
        return Result.ok(snapshot.toJson());
      } on FormatException catch (e) {
        return Result.fail(400, e.message);
      } on ArgumentError catch (e) {
        return Result.fail(400, e.message?.toString() ?? e.toString());
      } catch (e) {
        return Result.fail(500, e.toString());
      }
    });
  }

  Future<Response> deleteRule(Request request) async {
    return _withSession(request, (session, sshPort) async {
      try {
        final payload = jsonDecode(await request.readAsString());
        if (payload is! Map<String, dynamic>) {
          return Result.fail(400, '无效的删除请求体。');
        }
        final input = FirewallRuleDeleteInput.fromJson(payload);
        final snapshot = await _firewallService.deleteRule(
          session,
          input,
          sshPort: sshPort,
        );
        return Result.ok(snapshot.toJson());
      } on FormatException catch (e) {
        return Result.fail(400, e.message);
      } on ArgumentError catch (e) {
        return Result.fail(400, e.message?.toString() ?? e.toString());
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
    Future<Response> Function(SshSession session, int sshPort) action,
  ) async {
    final connectionId = request.url.queryParameters['connectionId'];
    if (connectionId == null || connectionId.isEmpty) {
      return Result.fail(400, 'Missing connectionId');
    }

    if (_sshService.getClient(connectionId) == null) {
      return Result.fail(404, 'Connection not found');
    }

    final sshPort = _sshService.metadataFor(connectionId)?.port ?? 22;
    try {
      final session = await _sessionResolver.createForConnection(connectionId);
      return await action(session, sshPort);
    } catch (e) {
      return Result.fail(500, e.toString());
    }
  }
}
