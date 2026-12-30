enum SystemdScope { system, user }

class SystemdUnitSummary {
  final String name;
  final String loadState;
  final String activeState;
  final String subState;
  final String unitFileState;
  final String description;
  final bool isCritical;

  const SystemdUnitSummary({
    required this.name,
    required this.loadState,
    required this.activeState,
    required this.subState,
    required this.unitFileState,
    required this.description,
    required this.isCritical,
  });

  SystemdUnitSummary copyWith({
    String? loadState,
    String? activeState,
    String? subState,
    String? unitFileState,
    String? description,
  }) {
    return SystemdUnitSummary(
      name: name,
      loadState: loadState ?? this.loadState,
      activeState: activeState ?? this.activeState,
      subState: subState ?? this.subState,
      unitFileState: unitFileState ?? this.unitFileState,
      description: description ?? this.description,
      isCritical: isCritical,
    );
  }

  Map<String, dynamic> toJson() => {
    'name': name,
    'loadState': loadState,
    'activeState': activeState,
    'subState': subState,
    'unitFileState': unitFileState,
    'description': description,
    'isCritical': isCritical,
  };
}

class SystemdUnitSnapshot {
  final bool available;
  final String? unavailableReason;
  final SystemdScope scope;
  final bool isRoot;
  final bool usedSudo;
  final bool canManage;
  final List<SystemdUnitSummary> items;

  const SystemdUnitSnapshot({
    required this.available,
    this.unavailableReason,
    required this.scope,
    required this.isRoot,
    required this.usedSudo,
    required this.canManage,
    required this.items,
  });

  Map<String, dynamic> toJson() => {
    'available': available,
    'unavailableReason': unavailableReason,
    'scope': scope.name,
    'isRoot': isRoot,
    'usedSudo': usedSudo,
    'canManage': canManage,
    'items': items.map((item) => item.toJson()).toList(),
  };
}

class SystemdUnitDetail {
  final String name;
  final String description;
  final String loadState;
  final String activeState;
  final String subState;
  final String unitFileState;
  final int? mainPid;
  final int? memoryCurrentBytes;
  final int? cpuUsageNsec;
  final int? tasksCurrent;
  final String? fragmentPath;
  final List<String> dropInPaths;
  final String? execStart;
  final String? user;
  final String? workingDirectory;
  final String? restartPolicy;
  final String? activeEnterTimestamp;
  final String? inactiveEnterTimestamp;
  final String? result;
  final bool canReload;
  final bool isCustom;
  final bool isCritical;

  const SystemdUnitDetail({
    required this.name,
    required this.description,
    required this.loadState,
    required this.activeState,
    required this.subState,
    required this.unitFileState,
    this.mainPid,
    this.memoryCurrentBytes,
    this.cpuUsageNsec,
    this.tasksCurrent,
    this.fragmentPath,
    this.dropInPaths = const [],
    this.execStart,
    this.user,
    this.workingDirectory,
    this.restartPolicy,
    this.activeEnterTimestamp,
    this.inactiveEnterTimestamp,
    this.result,
    required this.canReload,
    required this.isCustom,
    required this.isCritical,
  });

  Map<String, dynamic> toJson() => {
    'name': name,
    'description': description,
    'loadState': loadState,
    'activeState': activeState,
    'subState': subState,
    'unitFileState': unitFileState,
    'mainPid': mainPid,
    'memoryCurrentBytes': memoryCurrentBytes,
    'cpuUsageNsec': cpuUsageNsec,
    'tasksCurrent': tasksCurrent,
    'fragmentPath': fragmentPath,
    'dropInPaths': dropInPaths,
    'execStart': execStart,
    'user': user,
    'workingDirectory': workingDirectory,
    'restartPolicy': restartPolicy,
    'activeEnterTimestamp': activeEnterTimestamp,
    'inactiveEnterTimestamp': inactiveEnterTimestamp,
    'result': result,
    'canReload': canReload,
    'isCustom': isCustom,
    'isCritical': isCritical,
  };
}

class SystemdUnitFileContent {
  final String unit;
  final String path;
  final String content;
  final bool writable;

  const SystemdUnitFileContent({
    required this.unit,
    required this.path,
    required this.content,
    required this.writable,
  });

  Map<String, dynamic> toJson() => {
    'unit': unit,
    'path': path,
    'content': content,
    'writable': writable,
  };
}

class SystemdLogSnapshot {
  final String unit;
  final SystemdScope scope;
  final String content;

  const SystemdLogSnapshot({
    required this.unit,
    required this.scope,
    required this.content,
  });

  Map<String, dynamic> toJson() => {
    'unit': unit,
    'scope': scope.name,
    'content': content,
  };
}

class SystemdLogStreamEvent {
  final String event;
  final String text;

  const SystemdLogStreamEvent(this.event, this.text);
}
