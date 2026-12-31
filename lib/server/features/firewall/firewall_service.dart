import 'package:host_deck/server/core/ssh/ssh_repository.dart';
import 'package:host_deck/server/core/ssh/ssh_session.dart';
import 'package:host_deck/server/features/firewall/firewall_models.dart';

class FirewallService {
  static const _metaMarker = '__HD_FW_META__';
  static const _verboseMarker = '__HD_FW_VERBOSE__';
  static const _numberedMarker = '__HD_FW_NUMBERED__';
  static const _zoneMarker = '__HD_FW_ZONE__';

  static const Set<String> allowedActions = {
    'allow',
    'deny',
    'reject',
    'limit',
  };
  static const Set<String> allowedProtocols = {'tcp', 'udp', 'any'};
  static final RegExp _zoneOrServicePattern = RegExp(r'^[a-zA-Z0-9_-]{1,64}$');
  static final RegExp _ipv4CidrPattern = RegExp(
    r'^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:/(\d{1,2}))?$',
  );
  static final RegExp _ipv6CidrPattern = RegExp(
    r'^[0-9a-fA-F:]+(?:/(\d{1,3}))?$',
  );
  static final RegExp _singlePortPattern = RegExp(r'^(\d{1,5})$');
  static final RegExp _rangePortPattern = RegExp(r'^(\d{1,5})[:-](\d{1,5})$');

  final SshRepository _repository;

  FirewallService(this._repository);

  static String shellQuote(String value) =>
      "'${value.replaceAll("'", "'\\''")}'";

  static String validateAction(String raw) {
    final value = raw.trim().toLowerCase();
    if (!allowedActions.contains(value)) {
      throw ArgumentError('不支持的防火墙动作：$raw');
    }
    return value;
  }

  static String validateProtocol(String raw) {
    final value = raw.trim().toLowerCase();
    if (!allowedProtocols.contains(value)) {
      throw ArgumentError('不支持的协议：$raw，仅支持 tcp、udp 或 any。');
    }
    return value;
  }

  static String? validatePortSpec(String? raw) {
    if (raw == null || raw.trim().isEmpty) return null;
    final trimmed = raw.trim();
    final single = _singlePortPattern.firstMatch(trimmed);
    if (single != null) {
      final port = int.parse(single.group(1)!);
      if (port < 1 || port > 65535) {
        throw ArgumentError('端口范围必须在 1-65535 之间。');
      }
      return '$port';
    }
    final range = _rangePortPattern.firstMatch(trimmed);
    if (range != null) {
      final start = int.parse(range.group(1)!);
      final end = int.parse(range.group(2)!);
      if (start < 1 || end > 65535 || start >= end) {
        throw ArgumentError('端口范围无效：$trimmed');
      }
      return '$start:$end';
    }
    throw ArgumentError('无效的端口格式：$trimmed（支持单端口如 8080 或范围如 8000:8010）。');
  }

  static String? validateZoneOrService(String? raw, String fieldLabel) {
    if (raw == null || raw.trim().isEmpty) return null;
    final trimmed = raw.trim();
    if (!_zoneOrServicePattern.hasMatch(trimmed)) {
      throw ArgumentError('无效的$fieldLabel：$trimmed');
    }
    return trimmed;
  }

  static String? validateSource(String? raw) {
    if (raw == null || raw.trim().isEmpty) return null;
    final trimmed = raw.trim();
    if (trimmed.toLowerCase() == 'any' || trimmed.toLowerCase() == 'anywhere') {
      return null;
    }

    final ipv4 = _ipv4CidrPattern.firstMatch(trimmed);
    if (ipv4 != null) {
      for (var i = 1; i <= 4; i++) {
        final octet = int.parse(ipv4.group(i)!);
        if (octet > 255) {
          throw ArgumentError('无效的 IPv4 地址：$trimmed');
        }
      }
      final prefix = ipv4.group(5);
      if (prefix != null && int.parse(prefix) > 32) {
        throw ArgumentError('无效的 IPv4 CIDR 前缀：$trimmed');
      }
      return trimmed;
    }

    if (trimmed.contains(':') && _ipv6CidrPattern.hasMatch(trimmed)) {
      final parts = trimmed.split('/');
      if (parts.length <= 2) {
        final prefix = parts.length == 2 ? int.tryParse(parts[1]) : null;
        if (parts.length == 1 ||
            (prefix != null && prefix >= 0 && prefix <= 128)) {
          return trimmed;
        }
      }
    }

    throw ArgumentError('来源地址仅支持有效的 IPv4/IPv6 或 CIDR（例如 10.0.0.0/8）。');
  }

  static String? sanitizeComment(String? raw) {
    if (raw == null) return null;
    final cleaned = raw
        .replaceAll(RegExp(r'[\r\n\t\x00-\x1f]'), ' ')
        .replaceAll(RegExp(r'["`]'), '')
        .trim();
    if (cleaned.isEmpty) return null;
    return cleaned.length > 80 ? cleaned.substring(0, 80) : cleaned;
  }

  static bool portSpecCoversPort(String? portSpec, int targetPort) {
    if (portSpec == null || portSpec.trim().isEmpty) return false;
    final normalized = portSpec.trim();
    final single = _singlePortPattern.firstMatch(normalized);
    if (single != null) {
      return int.parse(single.group(1)!) == targetPort;
    }
    final range = _rangePortPattern.firstMatch(normalized);
    if (range != null) {
      final start = int.parse(range.group(1)!);
      final end = int.parse(range.group(2)!);
      return targetPort >= start && targetPort <= end;
    }
    return false;
  }

  static bool ruleCoversSshPort(FirewallRule rule, int sshPort) {
    if (rule.direction != 'in') return false;
    if (rule.protocol != 'tcp' && rule.protocol != 'any') return false;
    if (portSpecCoversPort(rule.port, sshPort)) {
      return true;
    }
    if (sshPort == 22) {
      final svc = (rule.service ?? '').toLowerCase();
      if (svc == 'ssh' || svc == 'openssh') {
        return true;
      }
    }
    return false;
  }

  Future<FirewallSnapshot> getStatus(
    SshSession session, {
    int sshPort = 22,
    String? zone,
  }) async {
    final validZone = validateZoneOrService(zone, '区域');
    final script = _buildInspectCommand(requestedZone: validZone);
    final output = await _repository.exec(session, script);
    return parseInspectOutput(output, sshPort: sshPort);
  }

  Future<FirewallSnapshot> setEnabled(
    SshSession session, {
    required bool enabled,
    bool ensureSshAllowed = true,
    int sshPort = 22,
    String? zone,
  }) async {
    final current = await getStatus(session, sshPort: sshPort, zone: zone);
    if (!current.available) {
      throw StateError(current.unavailableReason ?? '目标主机未安装 UFW 或 firewalld。');
    }
    if (!current.canManage) {
      throw StateError('权限不足：当前 SSH 用户非 root 且未配置免密 sudo。');
    }

    if (current.backend == FirewallBackend.ufw) {
      final commands = <String>[];
      if (enabled && ensureSshAllowed && !current.sshPortAllowed) {
        commands.add(
          'ufw allow $sshPort/tcp comment ${shellQuote('HostDeck SSH')}',
        );
      }
      commands.add(enabled ? 'ufw --force enable' : 'ufw disable');
      await _runPrivileged(session, commands.join(' && '), '切换 UFW 状态失败');
    } else if (current.backend == FirewallBackend.firewalld) {
      if (enabled) {
        await _runPrivileged(
          session,
          'systemctl enable --now firewalld',
          '启动 firewalld 失败',
        );
        if (ensureSshAllowed) {
          final targetArg = sshPort == 22
              ? '--add-service=ssh'
              : '--add-port=$sshPort/tcp';
          final zoneArg = current.activeZone != null
              ? '--zone=${shellQuote(current.activeZone!)} '
              : '';
          await _runPrivileged(
            session,
            'firewall-cmd --permanent $zoneArg$targetArg && firewall-cmd --reload',
            '放行当前 SSH 端口失败',
          );
        }
      } else {
        await _runPrivileged(
          session,
          'systemctl disable --now firewalld',
          '停止 firewalld 失败',
        );
      }
    }

    return getStatus(session, sshPort: sshPort, zone: zone);
  }

  Future<FirewallSnapshot> addRule(
    SshSession session,
    FirewallRuleInput input, {
    int sshPort = 22,
  }) async {
    final action = validateAction(input.action);
    final protocol = validateProtocol(input.protocol);
    final port = validatePortSpec(input.port);
    final service = validateZoneOrService(input.service, '服务名');
    final source = validateSource(input.source);
    final comment = sanitizeComment(input.comment);
    final zone = validateZoneOrService(input.zone, '区域');

    if (port == null && service == null) {
      throw ArgumentError('请指定端口或预置服务名。');
    }

    // Prevent accidental SSH lockout when denying/rejecting the active SSH port.
    final affectsSsh =
        (action == 'deny' || action == 'reject') &&
        source == null &&
        (protocol == 'tcp' || protocol == 'any') &&
        (portSpecCoversPort(port, sshPort) ||
            (sshPort == 22 && (service?.toLowerCase() == 'ssh')));
    if (affectsSsh && !input.force) {
      throw ArgumentError(
        '安全拦截：该规则将阻断当前 SSH 端口（$sshPort），可能导致立即失联。如确需执行请二次确认。',
      );
    }

    final current = await getStatus(session, sshPort: sshPort, zone: zone);
    if (!current.available) {
      throw StateError(current.unavailableReason ?? '目标主机未安装 UFW 或 firewalld。');
    }
    if (!current.canManage) {
      throw StateError('权限不足：当前 SSH 用户非 root 且未配置免密 sudo。');
    }

    if (current.backend == FirewallBackend.ufw) {
      final cmd = buildUfwAddCommand(
        action: action,
        port: port,
        protocol: protocol,
        service: service,
        source: source,
        comment: comment,
      );
      await _runPrivileged(session, cmd, '新增 UFW 规则失败');
    } else if (current.backend == FirewallBackend.firewalld) {
      final targetZone = zone ?? current.activeZone;
      final cmd = buildFirewalldAddCommand(
        action: action,
        port: port,
        protocol: protocol,
        service: service,
        source: source,
        zone: targetZone,
      );
      await _runPrivileged(
        session,
        '$cmd && firewall-cmd --reload',
        '新增 firewalld 规则失败',
      );
    }

    return getStatus(session, sshPort: sshPort, zone: zone);
  }

  Future<FirewallSnapshot> deleteRule(
    SshSession session,
    FirewallRuleDeleteInput input, {
    int sshPort = 22,
  }) async {
    final zone = validateZoneOrService(input.zone, '区域');
    final current = await getStatus(session, sshPort: sshPort, zone: zone);
    if (!current.available) {
      throw StateError(current.unavailableReason ?? '目标主机未安装 UFW 或 firewalld。');
    }
    if (!current.canManage) {
      throw StateError('权限不足：当前 SSH 用户非 root 且未配置免密 sudo。');
    }

    final matched = current.rules.where((rule) => rule.id == input.id).toList();
    final targetRule = matched.isNotEmpty ? matched.first : null;
    if (targetRule != null && targetRule.isSshProtected && !input.force) {
      final otherAllowingSsh = current.rules.any(
        (rule) =>
            rule.id != targetRule.id &&
            rule.isSshProtected &&
            (rule.action == 'allow' || rule.action == 'limit'),
      );
      if (current.active && !otherAllowingSsh) {
        throw ArgumentError(
          '安全拦截：删除该规则后当前 SSH 端口（$sshPort）将没有放行规则，可能导致失联。如确需删除请二次确认。',
        );
      }
    }

    if (current.backend == FirewallBackend.ufw) {
      final number = int.tryParse(input.id.trim());
      if (number == null || number <= 0) {
        throw ArgumentError('无效的 UFW 规则编号：${input.id}');
      }
      await _runPrivileged(
        session,
        'ufw --force delete $number',
        '删除 UFW 规则失败',
      );
    } else if (current.backend == FirewallBackend.firewalld) {
      final targetZone = zone ?? current.activeZone;
      final zoneArg = targetZone != null
          ? '--zone=${shellQuote(targetZone)} '
          : '';
      late final String removeCmd;
      if (input.kind == 'port') {
        final validPort = validatePortSpec(input.port)?.replaceAll(':', '-');
        final validProto = validateProtocol(input.protocol ?? 'tcp');
        if (validPort == null || validProto == 'any') {
          throw ArgumentError('无效的 firewalld 端口规则。');
        }
        removeCmd =
            'firewall-cmd --permanent $zoneArg--remove-port=${shellQuote('$validPort/$validProto')}';
      } else if (input.kind == 'service') {
        final validService = validateZoneOrService(input.service, '服务名');
        if (validService == null) {
          throw ArgumentError('无效的 firewalld 服务名。');
        }
        removeCmd =
            'firewall-cmd --permanent $zoneArg--remove-service=${shellQuote(validService)}';
      } else if (input.kind == 'rich') {
        final rawRich = (input.raw ?? '').trim();
        if (rawRich.isEmpty ||
            rawRich.contains('\n') ||
            rawRich.contains('\r')) {
          throw ArgumentError('无效的 firewalld 富规则。');
        }
        removeCmd =
            'firewall-cmd --permanent $zoneArg--remove-rich-rule=${shellQuote(rawRich)}';
      } else {
        throw ArgumentError('不支持删除的规则类型：${input.kind}');
      }

      await _runPrivileged(
        session,
        '$removeCmd && firewall-cmd --reload',
        '删除 firewalld 规则失败',
      );
    }

    return getStatus(session, sshPort: sshPort, zone: zone);
  }

  static String buildUfwAddCommand({
    required String action,
    String? port,
    required String protocol,
    String? service,
    String? source,
    String? comment,
  }) {
    final args = <String>['ufw', action];
    if (source != null) {
      args.addAll(['from', shellQuote(source), 'to', 'any']);
      if (port != null) {
        args.addAll(['port', shellQuote(port)]);
        if (protocol != 'any') {
          args.addAll(['proto', protocol]);
        }
      } else if (service != null) {
        args.addAll(['app', shellQuote(service)]);
      }
    } else if (port != null) {
      if (port.contains(':')) {
        // UFW requires explicit protocol when specifying a port range.
        final rangeProto = protocol == 'any' ? 'tcp' : protocol;
        args.add(shellQuote('$port/$rangeProto'));
      } else {
        args.add(
          protocol == 'any' ? shellQuote(port) : shellQuote('$port/$protocol'),
        );
      }
    } else if (service != null) {
      args.add(shellQuote(service));
    }

    if (comment != null) {
      args.addAll(['comment', shellQuote(comment)]);
    }
    return args.join(' ');
  }

  static String buildFirewalldAddCommand({
    required String action,
    String? port,
    required String protocol,
    String? service,
    String? source,
    String? zone,
  }) {
    final zoneArg = zone != null ? '--zone=${shellQuote(zone)} ' : '';
    final normalizedPort = port?.replaceAll(':', '-');

    if (action == 'allow' && source == null) {
      if (service != null) {
        return 'firewall-cmd --permanent $zoneArg--add-service=${shellQuote(service)}';
      }
      if (normalizedPort != null) {
        if (protocol == 'any') {
          return 'firewall-cmd --permanent $zoneArg--add-port=${shellQuote('$normalizedPort/tcp')} '
              '&& firewall-cmd --permanent $zoneArg--add-port=${shellQuote('$normalizedPort/udp')}';
        }
        return 'firewall-cmd --permanent $zoneArg--add-port=${shellQuote('$normalizedPort/$protocol')}';
      }
    }

    // Use firewalld rich rules for source filtering or deny/reject/limit actions.
    final family = (source != null && source.contains(':')) ? 'ipv6' : 'ipv4';
    final richAction = switch (action) {
      'allow' => 'accept',
      'deny' => 'drop',
      'reject' => 'reject',
      'limit' => 'accept',
      _ => 'accept',
    };
    final parts = <String>['rule family="$family"'];
    if (source != null) {
      parts.add('source address="$source"');
    }
    if (service != null) {
      parts.add('service name="$service"');
    } else if (normalizedPort != null) {
      final richProto = protocol == 'any' ? 'tcp' : protocol;
      parts.add('port port="$normalizedPort" protocol="$richProto"');
    }
    if (action == 'limit') {
      parts.add('limit value="6/m"');
    }
    parts.add(richAction);
    final richRule = parts.join(' ');
    return 'firewall-cmd --permanent $zoneArg--add-rich-rule=${shellQuote(richRule)}';
  }

  static FirewallSnapshot parseInspectOutput(
    String output, {
    int sshPort = 22,
  }) {
    final metaIndex = output.indexOf(_metaMarker);
    final verboseIndex = output.indexOf(_verboseMarker);
    final numberedIndex = output.indexOf(_numberedMarker);
    final zoneIndex = output.indexOf(_zoneMarker);

    if (metaIndex == -1 || verboseIndex == -1 || verboseIndex < metaIndex) {
      throw StateError('无法解析远端防火墙状态输出。');
    }

    final metaSection = output
        .substring(metaIndex + _metaMarker.length, verboseIndex)
        .trim();
    final verboseSection = numberedIndex != -1 && numberedIndex > verboseIndex
        ? output.substring(verboseIndex + _verboseMarker.length, numberedIndex)
        : output.substring(verboseIndex + _verboseMarker.length);
    final numberedSection = numberedIndex != -1
        ? (zoneIndex != -1 && zoneIndex > numberedIndex
              ? output.substring(
                  numberedIndex + _numberedMarker.length,
                  zoneIndex,
                )
              : output.substring(numberedIndex + _numberedMarker.length))
        : '';
    final zoneSection = zoneIndex != -1
        ? output.substring(zoneIndex + _zoneMarker.length)
        : '';

    final meta = <String, String>{};
    for (final line in metaSection.split('\n')) {
      final idx = line.indexOf('=');
      if (idx <= 0) continue;
      meta[line.substring(0, idx).trim()] = line.substring(idx + 1).trim();
    }

    final isRoot = meta['uid'] == '0';
    final usedSudo = meta['used_sudo'] == '1';
    final canManage = isRoot || usedSudo;
    final dockerRunning = meta['has_docker_sock'] == '1';
    final backendName = meta['backend'] ?? 'none';

    if (backendName == 'ufw') {
      return _parseUfwSnapshot(
        verboseSection: verboseSection,
        numberedSection: numberedSection,
        sshPort: sshPort,
        dockerRunning: dockerRunning,
        isRoot: isRoot,
        usedSudo: usedSudo,
        canManage: canManage,
      );
    }

    if (backendName == 'firewalld') {
      return _parseFirewalldSnapshot(
        meta: meta,
        zoneSection: zoneSection,
        sshPort: sshPort,
        dockerRunning: dockerRunning,
        isRoot: isRoot,
        usedSudo: usedSudo,
        canManage: canManage,
      );
    }

    return FirewallSnapshot(
      backend: FirewallBackend.none,
      available: false,
      unavailableReason: '目标主机未检测到 UFW 或 firewalld 防火墙管理工具。',
      active: false,
      sshPort: sshPort,
      sshPortAllowed: true,
      dockerRunning: dockerRunning,
      isRoot: isRoot,
      usedSudo: usedSudo,
      canManage: canManage,
      rules: const [],
    );
  }

  static FirewallSnapshot _parseUfwSnapshot({
    required String verboseSection,
    required String numberedSection,
    required int sshPort,
    required bool dockerRunning,
    required bool isRoot,
    required bool usedSudo,
    required bool canManage,
  }) {
    var active = false;
    String? defaultIncoming;
    String? defaultOutgoing;

    for (final rawLine in verboseSection.split('\n')) {
      final line = rawLine.trim();
      if (line.startsWith('Status:')) {
        active =
            line.substring('Status:'.length).trim().toLowerCase() == 'active';
      } else if (line.startsWith('Default:')) {
        final rest = line.substring('Default:'.length);
        final inMatch = RegExp(r'(\w+)\s*\(incoming\)').firstMatch(rest);
        final outMatch = RegExp(r'(\w+)\s*\(outgoing\)').firstMatch(rest);
        defaultIncoming = inMatch?.group(1)?.toLowerCase();
        defaultOutgoing = outMatch?.group(1)?.toLowerCase();
      }
    }

    final rules = parseUfwNumberedRules(numberedSection, sshPort: sshPort);
    final sshAllowed =
        (defaultIncoming == 'allow') ||
        rules.any(
          (rule) =>
              rule.isSshProtected &&
              (rule.action == 'allow' || rule.action == 'limit'),
        );

    return FirewallSnapshot(
      backend: FirewallBackend.ufw,
      available: true,
      active: active,
      defaultIncoming: defaultIncoming,
      defaultOutgoing: defaultOutgoing,
      sshPort: sshPort,
      sshPortAllowed: sshAllowed,
      dockerRunning: dockerRunning,
      isRoot: isRoot,
      usedSudo: usedSudo,
      canManage: canManage,
      rules: rules,
    );
  }

  static List<FirewallRule> parseUfwNumberedRules(
    String output, {
    int sshPort = 22,
  }) {
    final result = <FirewallRule>[];
    final linePattern = RegExp(r'^\[\s*(\d+)\]\s+(.+)$');
    final bodyPattern = RegExp(
      r'^(.+?)\s+(ALLOW|DENY|REJECT|LIMIT)\s+(IN|OUT|FWD)\s+(.+)$',
    );

    for (final rawLine in output.split('\n')) {
      final line = rawLine.trim();
      final match = linePattern.firstMatch(line);
      if (match == null) continue;
      final id = match.group(1)!;
      var body = match.group(2)!.trim();

      String? comment;
      final commentIdx = body.indexOf('#');
      if (commentIdx != -1) {
        comment = body.substring(commentIdx + 1).trim();
        if (comment.isEmpty) comment = null;
        body = body.substring(0, commentIdx).trim();
      }

      final parsed = bodyPattern.firstMatch(body);
      if (parsed == null) continue;

      final toField = parsed.group(1)!.trim();
      final action = parsed.group(2)!.toLowerCase();
      final dirRaw = parsed.group(3)!.toLowerCase();
      final direction = dirRaw == 'out' ? 'out' : 'in';
      final fromField = parsed.group(4)!.trim();

      final ipv6 = toField.contains('(v6)') || fromField.contains('(v6)');
      final cleanTo = toField.replaceAll('(v6)', '').trim();
      final cleanFrom = fromField.replaceAll('(v6)', '').trim();

      String? port;
      String protocol = 'any';
      String? service;
      String kind = 'port';

      final portProtoMatch = RegExp(
        r'^(\d+(?::\d+)?)(?:/(tcp|udp))?$',
        caseSensitive: false,
      ).firstMatch(cleanTo);
      if (portProtoMatch != null) {
        port = portProtoMatch.group(1);
        protocol = (portProtoMatch.group(2) ?? 'any').toLowerCase();
      } else {
        // Handle entries like "22/tcp (OpenSSH)" or named apps like "OpenSSH".
        final embeddedPort = RegExp(
          r'^(\d+(?::\d+)?)/(tcp|udp)\b',
          caseSensitive: false,
        ).firstMatch(cleanTo);
        if (embeddedPort != null) {
          port = embeddedPort.group(1);
          protocol = embeddedPort.group(2)!.toLowerCase();
        } else {
          kind = 'service';
          service = cleanTo;
        }
      }

      var rule = FirewallRule(
        id: id,
        backend: FirewallBackend.ufw,
        kind: kind,
        action: action,
        direction: direction,
        port: port,
        protocol: protocol,
        service: service,
        source: cleanFrom.isEmpty ? 'Anywhere' : cleanFrom,
        ipv6: ipv6,
        comment: comment,
        raw: line,
        isSshProtected: false,
      );
      rule = rule.copyWith(isSshProtected: ruleCoversSshPort(rule, sshPort));
      result.add(rule);
    }

    return result;
  }

  static FirewallSnapshot _parseFirewalldSnapshot({
    required Map<String, String> meta,
    required String zoneSection,
    required int sshPort,
    required bool dockerRunning,
    required bool isRoot,
    required bool usedSudo,
    required bool canManage,
  }) {
    final active = meta['firewalld_state'] == 'running';
    final activeZone = (meta['active_zone'] ?? '').trim();
    final zones = (meta['zones'] ?? '')
        .split(RegExp(r'\s+'))
        .map((item) => item.trim())
        .where((item) => item.isNotEmpty)
        .toList();

    String? target;
    final rules = <FirewallRule>[];
    var inRichRules = false;
    var richIndex = 0;

    for (final rawLine in zoneSection.split('\n')) {
      final line = rawLine.trim();
      if (line.isEmpty) continue;

      if (line.startsWith('target:')) {
        inRichRules = false;
        target = line.substring('target:'.length).trim().toLowerCase();
      } else if (line.startsWith('services:')) {
        inRichRules = false;
        final services = line
            .substring('services:'.length)
            .trim()
            .split(RegExp(r'\s+'))
            .where((item) => item.isNotEmpty);
        for (final svc in services) {
          var rule = FirewallRule(
            id: 'service:$svc',
            backend: FirewallBackend.firewalld,
            kind: 'service',
            action: 'allow',
            direction: 'in',
            port: svc.toLowerCase() == 'ssh' ? '22' : null,
            protocol: 'tcp',
            service: svc,
            source: 'Anywhere',
            ipv6: false,
            raw: 'service:$svc',
            isSshProtected: false,
          );
          rule = rule.copyWith(
            isSshProtected: ruleCoversSshPort(rule, sshPort),
          );
          rules.add(rule);
        }
      } else if (line.startsWith('ports:')) {
        inRichRules = false;
        final ports = line
            .substring('ports:'.length)
            .trim()
            .split(RegExp(r'\s+'))
            .where((item) => item.isNotEmpty);
        for (final portEntry in ports) {
          final match = RegExp(
            r'^(\d+(?:-\d+)?)/(tcp|udp)$',
            caseSensitive: false,
          ).firstMatch(portEntry);
          if (match == null) continue;
          final normalizedPort = match.group(1)!.replaceAll('-', ':');
          final proto = match.group(2)!.toLowerCase();
          var rule = FirewallRule(
            id: 'port:$portEntry',
            backend: FirewallBackend.firewalld,
            kind: 'port',
            action: 'allow',
            direction: 'in',
            port: normalizedPort,
            protocol: proto,
            source: 'Anywhere',
            ipv6: false,
            raw: portEntry,
            isSshProtected: false,
          );
          rule = rule.copyWith(
            isSshProtected: ruleCoversSshPort(rule, sshPort),
          );
          rules.add(rule);
        }
      } else if (line.startsWith('rich rules:')) {
        inRichRules = true;
        final inline = line.substring('rich rules:'.length).trim();
        if (inline.isNotEmpty) {
          rules.add(_parseFirewalldRichRule(inline, ++richIndex, sshPort));
        }
      } else if (inRichRules && line.startsWith('rule ')) {
        rules.add(_parseFirewalldRichRule(line, ++richIndex, sshPort));
      } else if (line.contains(':')) {
        inRichRules = false;
      }
    }

    final defaultIncoming = target == 'accept'
        ? 'allow'
        : target == 'drop'
        ? 'deny'
        : target == '%%reject%%'
        ? 'reject'
        : 'deny';
    final sshAllowed =
        (defaultIncoming == 'allow') ||
        rules.any(
          (rule) =>
              rule.isSshProtected &&
              (rule.action == 'allow' || rule.action == 'limit'),
        );

    return FirewallSnapshot(
      backend: FirewallBackend.firewalld,
      available: true,
      active: active,
      defaultIncoming: defaultIncoming,
      defaultOutgoing: 'allow',
      activeZone: activeZone.isEmpty ? null : activeZone,
      zones: zones,
      sshPort: sshPort,
      sshPortAllowed: sshAllowed,
      dockerRunning: dockerRunning,
      isRoot: isRoot,
      usedSudo: usedSudo,
      canManage: canManage,
      rules: rules,
    );
  }

  static FirewallRule _parseFirewalldRichRule(
    String raw,
    int index,
    int sshPort,
  ) {
    final sourceMatch = RegExp(r'source address="([^"]+)"').firstMatch(raw);
    final portMatch = RegExp(
      r'port port="([^"]+)" protocol="([^"]+)"',
    ).firstMatch(raw);
    final serviceMatch = RegExp(r'service name="([^"]+)"').firstMatch(raw);
    final ipv6 = raw.contains('family="ipv6"');

    String action = 'allow';
    if (raw.contains(' drop')) {
      action = 'deny';
    } else if (raw.contains(' reject')) {
      action = 'reject';
    } else if (raw.contains('limit ')) {
      action = 'limit';
    }

    var rule = FirewallRule(
      id: 'rich:$index:$raw',
      backend: FirewallBackend.firewalld,
      kind: 'rich',
      action: action,
      direction: 'in',
      port: portMatch?.group(1)?.replaceAll('-', ':'),
      protocol: (portMatch?.group(2) ?? 'tcp').toLowerCase(),
      service: serviceMatch?.group(1),
      source: sourceMatch?.group(1) ?? 'Anywhere',
      ipv6: ipv6,
      raw: raw,
      isSshProtected: false,
    );
    return rule.copyWith(isSshProtected: ruleCoversSshPort(rule, sshPort));
  }

  Future<void> _runPrivileged(
    SshSession session,
    String innerCommand,
    String fallbackError,
  ) async {
    final script =
        '''
if [ "\$(id -u)" = "0" ]; then
  $innerCommand
elif command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
  sudo -n sh -c ${shellQuote(innerCommand)}
else
  echo "PERMISSION_DENIED_SUDO_REQUIRED" >&2
  exit 126
fi
''';
    final result = await _repository.execWithResult(
      session,
      script,
      login: false,
    );
    if (result.exitCode != 0) {
      final stderr = result.stderr.trim();
      if (stderr.contains('PERMISSION_DENIED_SUDO_REQUIRED')) {
        throw StateError('权限不足：当前 SSH 用户非 root 且未配置免密 sudo。');
      }
      final detail = stderr.isNotEmpty ? stderr : result.stdout.trim();
      throw StateError(detail.isNotEmpty ? detail : fallbackError);
    }
  }

  static String _buildInspectCommand({String? requestedZone}) {
    final quotedZone = requestedZone != null ? shellQuote(requestedZone) : "''";
    return '''
uid=\$(id -u 2>/dev/null || echo -1)
used_sudo=0
run_priv() {
  if [ "\$uid" = "0" ]; then
    "\$@"
  elif [ "\$used_sudo" = "1" ]; then
    sudo -n "\$@"
  else
    "\$@"
  fi
}
if [ "\$uid" != "0" ] && command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
  used_sudo=1
fi
has_docker_sock=0
if [ -S /var/run/docker.sock ]; then
  has_docker_sock=1
fi
has_ufw=0
if command -v ufw >/dev/null 2>&1; then
  has_ufw=1
fi
has_firewalld=0
if command -v firewall-cmd >/dev/null 2>&1; then
  has_firewalld=1
fi
ufw_active=0
if [ "\$has_ufw" = "1" ]; then
  if run_priv ufw status 2>/dev/null | grep -qi "Status: active"; then
    ufw_active=1
  fi
fi
firewalld_state="stopped"
if [ "\$has_firewalld" = "1" ]; then
  if run_priv firewall-cmd --state 2>/dev/null | grep -qi "running"; then
    firewalld_state="running"
  fi
fi
backend="none"
if [ "\$ufw_active" = "1" ]; then
  backend="ufw"
elif [ "\$firewalld_state" = "running" ]; then
  backend="firewalld"
elif [ "\$has_ufw" = "1" ]; then
  backend="ufw"
elif [ "\$has_firewalld" = "1" ]; then
  backend="firewalld"
fi
active_zone=""
zones=""
if [ "\$backend" = "firewalld" ] && [ "\$firewalld_state" = "running" ]; then
  req_zone=$quotedZone
  if [ -n "\$req_zone" ]; then
    active_zone="\$req_zone"
  else
    active_zone=\$(run_priv firewall-cmd --get-default-zone 2>/dev/null || true)
  fi
  zones=\$(run_priv firewall-cmd --get-zones 2>/dev/null || true)
fi
printf '__HD_FW_META__\\nuid=%s\\nused_sudo=%s\\nhas_docker_sock=%s\\nbackend=%s\\nfirewalld_state=%s\\nactive_zone=%s\\nzones=%s\\n__HD_FW_VERBOSE__\\n' "\$uid" "\$used_sudo" "\$has_docker_sock" "\$backend" "\$firewalld_state" "\$active_zone" "\$zones"
if [ "\$backend" = "ufw" ]; then
  run_priv ufw status verbose 2>/dev/null || true
fi
printf '\\n__HD_FW_NUMBERED__\\n'
if [ "\$backend" = "ufw" ]; then
  run_priv ufw status numbered 2>/dev/null || true
fi
printf '\\n__HD_FW_ZONE__\\n'
if [ "\$backend" = "firewalld" ] && [ "\$firewalld_state" = "running" ] && [ -n "\$active_zone" ]; then
  run_priv firewall-cmd --zone="\$active_zone" --list-all 2>/dev/null || true
fi
''';
  }
}
