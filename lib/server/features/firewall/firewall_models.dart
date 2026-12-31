enum FirewallBackend { ufw, firewalld, none }

class FirewallRule {
  final String id;
  final FirewallBackend backend;
  final String kind;
  final String action;
  final String direction;
  final String? port;
  final String protocol;
  final String? service;
  final String source;
  final bool ipv6;
  final String? comment;
  final String raw;
  final bool isSshProtected;

  const FirewallRule({
    required this.id,
    required this.backend,
    required this.kind,
    required this.action,
    required this.direction,
    this.port,
    required this.protocol,
    this.service,
    required this.source,
    required this.ipv6,
    this.comment,
    required this.raw,
    required this.isSshProtected,
  });

  FirewallRule copyWith({bool? isSshProtected}) {
    return FirewallRule(
      id: id,
      backend: backend,
      kind: kind,
      action: action,
      direction: direction,
      port: port,
      protocol: protocol,
      service: service,
      source: source,
      ipv6: ipv6,
      comment: comment,
      raw: raw,
      isSshProtected: isSshProtected ?? this.isSshProtected,
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'backend': backend.name,
    'kind': kind,
    'action': action,
    'direction': direction,
    'port': port,
    'protocol': protocol,
    'service': service,
    'source': source,
    'ipv6': ipv6,
    'comment': comment,
    'raw': raw,
    'isSshProtected': isSshProtected,
  };
}

class FirewallSnapshot {
  final FirewallBackend backend;
  final bool available;
  final String? unavailableReason;
  final bool active;
  final String? defaultIncoming;
  final String? defaultOutgoing;
  final String? activeZone;
  final List<String> zones;
  final int sshPort;
  final bool sshPortAllowed;
  final bool dockerRunning;
  final bool isRoot;
  final bool usedSudo;
  final bool canManage;
  final List<FirewallRule> rules;

  const FirewallSnapshot({
    required this.backend,
    required this.available,
    this.unavailableReason,
    required this.active,
    this.defaultIncoming,
    this.defaultOutgoing,
    this.activeZone,
    this.zones = const [],
    required this.sshPort,
    required this.sshPortAllowed,
    required this.dockerRunning,
    required this.isRoot,
    required this.usedSudo,
    required this.canManage,
    required this.rules,
  });

  Map<String, dynamic> toJson() => {
    'backend': backend.name,
    'available': available,
    'unavailableReason': unavailableReason,
    'active': active,
    'defaultIncoming': defaultIncoming,
    'defaultOutgoing': defaultOutgoing,
    'activeZone': activeZone,
    'zones': zones,
    'sshPort': sshPort,
    'sshPortAllowed': sshPortAllowed,
    'dockerRunning': dockerRunning,
    'isRoot': isRoot,
    'usedSudo': usedSudo,
    'canManage': canManage,
    'rules': rules.map((item) => item.toJson()).toList(),
  };
}

class FirewallRuleInput {
  final String action;
  final String? port;
  final String protocol;
  final String? service;
  final String? source;
  final String? comment;
  final String? zone;
  final bool force;

  const FirewallRuleInput({
    required this.action,
    this.port,
    this.protocol = 'tcp',
    this.service,
    this.source,
    this.comment,
    this.zone,
    this.force = false,
  });

  factory FirewallRuleInput.fromJson(Map<String, dynamic> json) {
    return FirewallRuleInput(
      action: (json['action'] ?? 'allow').toString(),
      port: json['port']?.toString(),
      protocol: (json['protocol'] ?? 'tcp').toString(),
      service: json['service']?.toString(),
      source: json['source']?.toString(),
      comment: json['comment']?.toString(),
      zone: json['zone']?.toString(),
      force: json['force'] == true,
    );
  }
}

class FirewallRuleDeleteInput {
  final String id;
  final String kind;
  final String? port;
  final String? protocol;
  final String? service;
  final String? raw;
  final String? zone;
  final bool force;

  const FirewallRuleDeleteInput({
    required this.id,
    required this.kind,
    this.port,
    this.protocol,
    this.service,
    this.raw,
    this.zone,
    this.force = false,
  });

  factory FirewallRuleDeleteInput.fromJson(Map<String, dynamic> json) {
    return FirewallRuleDeleteInput(
      id: (json['id'] ?? '').toString(),
      kind: (json['kind'] ?? '').toString(),
      port: json['port']?.toString(),
      protocol: json['protocol']?.toString(),
      service: json['service']?.toString(),
      raw: json['raw']?.toString(),
      zone: json['zone']?.toString(),
      force: json['force'] == true,
    );
  }
}
