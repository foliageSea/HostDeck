import 'dart:async';

import 'package:logging/logging.dart';

import 'package:host_deck/server/core/ssh/ssh_repository.dart';
import 'package:host_deck/server/core/ssh/ssh_session.dart';
import 'package:host_deck/server/features/docker/docker_container.dart';
import 'package:host_deck/server/features/docker/docker_container_service.dart';
import 'package:host_deck/server/features/ports/listening_port.dart';

class PortProcessMetadata {
  final String user;
  final String command;

  const PortProcessMetadata({required this.user, required this.command});
}

class _DockerPublishedBinding {
  final DockerContainer container;
  final String protocol;
  final String hostAddress;
  final int publicPort;
  final int containerPort;

  const _DockerPublishedBinding({
    required this.container,
    required this.protocol,
    required this.hostAddress,
    required this.publicPort,
    required this.containerPort,
  });
}

class ParsedRawPortSnapshot {
  final List<ListeningPort> items;
  final String source;
  final bool isRoot;
  final bool usedSudo;
  final bool hasDockerSock;

  const ParsedRawPortSnapshot({
    required this.items,
    required this.source,
    required this.isRoot,
    required this.usedSudo,
    required this.hasDockerSock,
  });
}

class PortService {
  static const _metaMarker = '__HD_META__';
  static const _portsMarker = '__HD_PORTS__';
  static const _psMarker = '__HD_PS__';
  static const Duration _dockerLookupTimeout = Duration(seconds: 5);

  static final RegExp _ssUserEntryPattern = RegExp(r'\("([^"]+)",pid=(\d+)');
  static final RegExp _netstatPidPattern = RegExp(r'^(\d+)/(.+)$');
  static final RegExp _dockerPortPattern = RegExp(
    r'^(?:(.*):)?(\d+)->(\d+)/(tcp|udp)$',
    caseSensitive: false,
  );

  final SshRepository _repository;
  final DockerContainerService? _dockerContainerService;
  final Logger _log = Logger('PortService');

  PortService(
    this._repository, {
    DockerContainerService? dockerContainerService,
  }) : _dockerContainerService = dockerContainerService;

  Future<ListeningPortSnapshot> listListeningPorts(SshSession session) async {
    final output = await _repository.exec(session, _inspectPortsCommand);
    final raw = parseRawOutput(output);

    List<DockerContainer> containers = const [];
    var dockerEnriched = false;
    final dockerService = _dockerContainerService;
    if (raw.hasDockerSock && dockerService != null) {
      try {
        containers = await dockerService
            .listContainers(session)
            .timeout(_dockerLookupTimeout);
        dockerEnriched = true;
      } catch (error) {
        _log.fine('Skipping Docker port enrichment: $error');
      }
    }

    final enriched = dockerEnriched
        ? enrichWithDockerContainers(raw.items, containers)
        : raw.items;
    final sorted = sortListeningPorts(enriched);
    final processVisibilityLimited =
        !raw.isRoot && !raw.usedSudo && sorted.any((item) => item.pid == null);

    return ListeningPortSnapshot(
      items: sorted,
      source: raw.source,
      isRoot: raw.isRoot,
      usedSudo: raw.usedSudo,
      processVisibilityLimited: processVisibilityLimited,
      dockerEnriched: dockerEnriched,
    );
  }

  static ParsedRawPortSnapshot parseRawOutput(String output) {
    final metaIndex = output.indexOf(_metaMarker);
    final portsIndex = output.indexOf(_portsMarker);
    final psIndex = output.indexOf(_psMarker);

    if (metaIndex == -1 || portsIndex == -1 || portsIndex < metaIndex) {
      throw StateError('无法解析远端端口占用输出。');
    }

    final metaSection = output
        .substring(metaIndex + _metaMarker.length, portsIndex)
        .trim();
    final portsSection = psIndex != -1 && psIndex > portsIndex
        ? output.substring(portsIndex + _portsMarker.length, psIndex)
        : output.substring(portsIndex + _portsMarker.length);
    final psSection = psIndex != -1 && psIndex > portsIndex
        ? output.substring(psIndex + _psMarker.length)
        : '';

    final meta = <String, String>{};
    for (final line in metaSection.split('\n')) {
      final idx = line.indexOf('=');
      if (idx <= 0) continue;
      meta[line.substring(0, idx).trim()] = line.substring(idx + 1).trim();
    }

    final source = meta['source'] ?? 'none';
    if (source != 'ss' && source != 'netstat') {
      throw StateError('目标主机未安装 ss 或 netstat，无法查询端口占用。');
    }

    final isRoot = meta['uid'] == '0';
    final usedSudo = meta['used_sudo'] == '1';
    final hasDockerSock = meta['has_docker_sock'] == '1';

    final psMap = parsePsTable(psSection);
    final parsedPorts = source == 'ss'
        ? parseSsOutput(portsSection)
        : parseNetstatOutput(portsSection);

    final enriched = parsedPorts.map((item) {
      final pid = item.pid;
      if (pid == null) return item;
      final process = psMap[pid];
      if (process == null) return item;
      return item.copyWith(
        user: process.user.isEmpty ? null : process.user,
        command: process.command.isEmpty ? null : process.command,
      );
    }).toList();

    return ParsedRawPortSnapshot(
      items: deduplicateListeningPorts(enriched),
      source: source,
      isRoot: isRoot,
      usedSudo: usedSudo,
      hasDockerSock: hasDockerSock,
    );
  }

  static Map<int, PortProcessMetadata> parsePsTable(String output) {
    final result = <int, PortProcessMetadata>{};
    for (final rawLine in output.split('\n')) {
      final line = rawLine.trimRight();
      if (line.isEmpty) continue;
      final parts = line.split('\t');
      if (parts.length < 2) continue;
      final pid = int.tryParse(parts[0].trim());
      if (pid == null || pid <= 0) continue;
      final user = parts[1].trim();
      final command = parts.length >= 3
          ? parts.sublist(2).join('\t').trim()
          : '';
      result[pid] = PortProcessMetadata(user: user, command: command);
    }
    return result;
  }

  static List<ListeningPort> parseSsOutput(String output) {
    final result = <ListeningPort>[];
    for (final rawLine in output.split('\n')) {
      final line = rawLine.trim();
      if (line.isEmpty) continue;
      final parts = line.split(RegExp(r'\s+'));
      if (parts.length < 5) continue;

      final netid = parts[0].toLowerCase();
      if (netid == 'netid') continue;

      final protocol = _normalizeProtocol(netid);
      if (protocol == null) continue;

      final state = parts[1].toUpperCase();
      if (protocol == 'tcp' && state != 'LISTEN') continue;
      if (protocol == 'udp' && state != 'UNCONN' && state != 'LISTEN') {
        continue;
      }

      final endpoint = _parseEndpoint(
        parts[4],
        isIpv6Hint: netid.endsWith('6'),
      );
      if (endpoint == null) continue;

      final processColumn = parts.length >= 7 ? parts.sublist(6).join(' ') : '';
      final process = _parseSsProcessColumn(processColumn);

      result.add(
        ListeningPort(
          protocol: protocol,
          ipVersion: endpoint.ipVersion,
          address: endpoint.address,
          port: endpoint.port,
          exposure: classifyExposure(endpoint.address),
          state: state,
          pid: process?.$1,
          processName: process?.$2,
        ),
      );
    }
    return result;
  }

  static List<ListeningPort> parseNetstatOutput(String output) {
    final result = <ListeningPort>[];
    for (final rawLine in output.split('\n')) {
      final line = rawLine.trim();
      if (line.isEmpty) continue;
      if (line.startsWith('Active ') || line.startsWith('Proto ')) continue;

      final parts = line.split(RegExp(r'\s+'));
      if (parts.length < 5) continue;

      final protoRaw = parts[0].toLowerCase();
      final protocol = _normalizeProtocol(protoRaw);
      if (protocol == null) continue;

      final endpoint = _parseEndpoint(
        parts[3],
        isIpv6Hint: protoRaw.endsWith('6'),
      );
      if (endpoint == null) continue;

      String state;
      String? pidProgramToken;

      if (protocol == 'tcp') {
        if (parts.length < 6) continue;
        state = parts[5].toUpperCase();
        if (state != 'LISTEN') continue;
        pidProgramToken = parts.length >= 7 ? parts[6] : null;
      } else {
        // UDP lines in netstat omit the state column, or occasionally show UNCONN/ESTABLISHED.
        state = 'UNCONN';
        if (parts.length >= 6) {
          final candidate = parts[5];
          if (_netstatPidPattern.hasMatch(candidate) || candidate == '-') {
            pidProgramToken = candidate;
          } else {
            final upper = candidate.toUpperCase();
            if (upper != 'UNCONN' && upper != 'LISTEN') continue;
            state = upper;
            pidProgramToken = parts.length >= 7 ? parts[6] : null;
          }
        }
      }

      int? pid;
      String? processName;
      if (pidProgramToken != null && pidProgramToken != '-') {
        final match = _netstatPidPattern.firstMatch(pidProgramToken);
        if (match != null) {
          pid = int.tryParse(match.group(1)!);
          final rawName = match.group(2)!.trim();
          processName = rawName.endsWith(':')
              ? rawName.substring(0, rawName.length - 1).trim()
              : rawName;
          if (processName.isEmpty) processName = null;
        }
      }

      result.add(
        ListeningPort(
          protocol: protocol,
          ipVersion: endpoint.ipVersion,
          address: endpoint.address,
          port: endpoint.port,
          exposure: classifyExposure(endpoint.address),
          state: state,
          pid: pid,
          processName: processName,
        ),
      );
    }
    return result;
  }

  static List<ListeningPort> enrichWithDockerContainers(
    List<ListeningPort> ports,
    List<DockerContainer> containers,
  ) {
    final bindings = <_DockerPublishedBinding>[];
    for (final container in containers) {
      if (container.state.toLowerCase() != 'running') continue;
      for (final portSpec in container.ports) {
        final match = _dockerPortPattern.firstMatch(portSpec.trim());
        if (match == null) continue;
        final rawHost = (match.group(1) ?? '').trim();
        final publicPort = int.tryParse(match.group(2)!);
        final containerPort = int.tryParse(match.group(3)!);
        final protocol = match.group(4)!.toLowerCase();
        if (publicPort == null || containerPort == null) continue;
        bindings.add(
          _DockerPublishedBinding(
            container: container,
            protocol: protocol,
            hostAddress: _normalizeHostAddress(rawHost),
            publicPort: publicPort,
            containerPort: containerPort,
          ),
        );
      }
    }

    if (bindings.isEmpty) return ports;

    return ports.map((item) {
      final matched = _findMatchingDockerBinding(item, bindings);
      if (matched == null) return item;
      return item.copyWith(
        dockerContainer: PortDockerContainer(
          id: matched.container.id,
          name: matched.container.name,
          image: matched.container.image,
          state: matched.container.state,
          containerPort: matched.containerPort,
        ),
      );
    }).toList();
  }

  static _DockerPublishedBinding? _findMatchingDockerBinding(
    ListeningPort port,
    List<_DockerPublishedBinding> bindings,
  ) {
    final normalizedPortAddr = _stripIpv4MappedPrefix(port.address);
    _DockerPublishedBinding? wildcardFallback;

    for (final binding in bindings) {
      if (binding.protocol != port.protocol ||
          binding.publicPort != port.port) {
        continue;
      }

      final bindingAddr = _stripIpv4MappedPrefix(binding.hostAddress);
      if (bindingAddr == normalizedPortAddr) {
        return binding;
      }

      final bindingIsWildcard = _isWildcardAddress(bindingAddr);
      final portIsWildcard = _isWildcardAddress(normalizedPortAddr);
      if (bindingIsWildcard && portIsWildcard) {
        wildcardFallback ??= binding;
      }
    }

    return wildcardFallback;
  }

  static List<ListeningPort> deduplicateListeningPorts(
    List<ListeningPort> ports,
  ) {
    final seen = <String, ListeningPort>{};
    for (final item in ports) {
      final key =
          '${item.protocol}|${item.ipVersion}|${item.address}|${item.port}';
      final existing = seen[key];
      if (existing == null) {
        seen[key] = item;
        continue;
      }
      // Prefer the entry that carries PID/command info, or lower PID.
      if (existing.pid == null && item.pid != null) {
        seen[key] = item;
      } else if (existing.pid != null &&
          item.pid != null &&
          item.pid! < existing.pid!) {
        seen[key] = item;
      }
    }
    return seen.values.toList();
  }

  static List<ListeningPort> sortListeningPorts(List<ListeningPort> ports) {
    final sorted = List<ListeningPort>.of(ports);
    sorted.sort((left, right) {
      final portCmp = left.port.compareTo(right.port);
      if (portCmp != 0) return portCmp;
      final protoCmp = left.protocol.compareTo(right.protocol);
      if (protoCmp != 0) return protoCmp;
      final ipCmp = left.ipVersion.compareTo(right.ipVersion);
      if (ipCmp != 0) return ipCmp;
      return left.address.compareTo(right.address);
    });
    return sorted;
  }

  static PortExposure classifyExposure(String address) {
    final normalized = _stripIpv4MappedPrefix(address).toLowerCase();
    if (_isWildcardAddress(normalized)) {
      return PortExposure.all;
    }
    if (normalized == '::1' ||
        normalized == 'localhost' ||
        normalized.startsWith('127.')) {
      return PortExposure.loopback;
    }
    return PortExposure.specific;
  }

  static String? _normalizeProtocol(String raw) {
    if (raw == 'tcp' || raw == 'tcp6') return 'tcp';
    if (raw == 'udp' || raw == 'udp6') return 'udp';
    return null;
  }

  static ({String address, int port, int ipVersion})? _parseEndpoint(
    String token, {
    required bool isIpv6Hint,
  }) {
    final trimmed = token.trim();
    final colonIndex = trimmed.lastIndexOf(':');
    if (colonIndex <= 0 || colonIndex == trimmed.length - 1) {
      return null;
    }

    final portStr = trimmed.substring(colonIndex + 1);
    final port = int.tryParse(portStr);
    if (port == null || port <= 0 || port > 65535) {
      return null;
    }

    final rawHost = trimmed.substring(0, colonIndex).trim();
    final isBracketed = rawHost.startsWith('[') && rawHost.endsWith(']');
    final normalizedHost = _normalizeHostAddress(rawHost);
    if (normalizedHost.isEmpty) {
      return null;
    }

    final ipVersion =
        (isIpv6Hint || isBracketed || normalizedHost.contains(':')) ? 6 : 4;

    return (address: normalizedHost, port: port, ipVersion: ipVersion);
  }

  static String _normalizeHostAddress(String raw) {
    var value = raw.trim();
    if (value.startsWith('[') && value.endsWith(']') && value.length >= 2) {
      value = value.substring(1, value.length - 1).trim();
    }
    final scopeIndex = value.indexOf('%');
    if (scopeIndex > 0) {
      value = value.substring(0, scopeIndex);
    }
    return value;
  }

  static String _stripIpv4MappedPrefix(String address) {
    final lower = address.toLowerCase();
    if (lower.startsWith('::ffff:')) {
      return address.substring(7);
    }
    return address;
  }

  static bool _isWildcardAddress(String address) {
    return address.isEmpty ||
        address == '0.0.0.0' ||
        address == '::' ||
        address == '*';
  }

  static (int, String)? _parseSsProcessColumn(String column) {
    if (column.isEmpty) return null;
    (int, String)? chosen;
    for (final match in _ssUserEntryPattern.allMatches(column)) {
      final name = match.group(1)?.trim() ?? '';
      final pid = int.tryParse(match.group(2) ?? '');
      if (pid == null || pid <= 0) continue;
      if (chosen == null || pid < chosen.$1) {
        chosen = (pid, name);
      }
    }
    return chosen;
  }

  static const String _inspectPortsCommand = r'''
uid=$(id -u 2>/dev/null || echo -1)
used_sudo=0
if [ "$uid" != "0" ] && command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
  used_sudo=1
fi
has_docker_sock=0
if [ -S /var/run/docker.sock ]; then
  has_docker_sock=1
fi
source_tool="none"
if command -v ss >/dev/null 2>&1; then
  source_tool="ss"
elif command -v netstat >/dev/null 2>&1; then
  source_tool="netstat"
fi
printf '__HD_META__\nuid=%s\nused_sudo=%s\nhas_docker_sock=%s\nsource=%s\n__HD_PORTS__\n' "$uid" "$used_sudo" "$has_docker_sock" "$source_tool"
if [ "$source_tool" = "ss" ]; then
  if [ "$used_sudo" = "1" ]; then
    sudo -n ss -tulnp 2>/dev/null || ss -tulnp 2>/dev/null || ss -tuln 2>/dev/null || true
  else
    ss -tulnp 2>/dev/null || ss -tuln 2>/dev/null || true
  fi
elif [ "$source_tool" = "netstat" ]; then
  if [ "$used_sudo" = "1" ]; then
    sudo -n netstat -tulnp 2>/dev/null || netstat -tulnp 2>/dev/null || netstat -tuln 2>/dev/null || true
  else
    netstat -tulnp 2>/dev/null || netstat -tuln 2>/dev/null || true
  fi
fi
printf '\n__HD_PS__\n'
ps -eo pid=,user=,args= 2>/dev/null | awk 'BEGIN { OFS="\t" } {
  pid=$1; user=$2; cmd="";
  for (i=3; i<=NF; i++) cmd = cmd (i==3 ? "" : " ") $i;
  print pid, user, cmd;
}'
''';
}
