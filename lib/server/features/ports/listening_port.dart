enum PortExposure { loopback, all, specific }

class PortDockerContainer {
  final String id;
  final String name;
  final String image;
  final String state;
  final int containerPort;

  const PortDockerContainer({
    required this.id,
    required this.name,
    required this.image,
    required this.state,
    required this.containerPort,
  });

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'image': image,
    'state': state,
    'containerPort': containerPort,
  };
}

class ListeningPort {
  final String protocol;
  final int ipVersion;
  final String address;
  final int port;
  final PortExposure exposure;
  final String state;
  final int? pid;
  final String? processName;
  final String? user;
  final String? command;
  final PortDockerContainer? dockerContainer;

  const ListeningPort({
    required this.protocol,
    required this.ipVersion,
    required this.address,
    required this.port,
    required this.exposure,
    required this.state,
    this.pid,
    this.processName,
    this.user,
    this.command,
    this.dockerContainer,
  });

  ListeningPort copyWith({
    String? user,
    String? command,
    PortDockerContainer? dockerContainer,
  }) {
    return ListeningPort(
      protocol: protocol,
      ipVersion: ipVersion,
      address: address,
      port: port,
      exposure: exposure,
      state: state,
      pid: pid,
      processName: processName,
      user: user ?? this.user,
      command: command ?? this.command,
      dockerContainer: dockerContainer ?? this.dockerContainer,
    );
  }

  Map<String, dynamic> toJson() => {
    'protocol': protocol,
    'ipVersion': ipVersion,
    'address': address,
    'port': port,
    'exposure': exposure.name,
    'state': state,
    'pid': pid,
    'processName': processName,
    'user': user,
    'command': command,
    'dockerContainer': dockerContainer?.toJson(),
  };
}

class ListeningPortSnapshot {
  final List<ListeningPort> items;
  final String source;
  final bool isRoot;
  final bool usedSudo;
  final bool processVisibilityLimited;
  final bool dockerEnriched;

  const ListeningPortSnapshot({
    required this.items,
    required this.source,
    required this.isRoot,
    required this.usedSudo,
    required this.processVisibilityLimited,
    required this.dockerEnriched,
  });

  Map<String, dynamic> toJson() => {
    'items': items.map((item) => item.toJson()).toList(),
    'source': source,
    'isRoot': isRoot,
    'usedSudo': usedSudo,
    'processVisibilityLimited': processVisibilityLimited,
    'dockerEnriched': dockerEnriched,
  };
}
