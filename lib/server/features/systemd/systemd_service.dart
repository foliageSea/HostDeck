import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dartssh2/dartssh2.dart';

import 'package:host_deck/server/core/ssh/ssh_repository.dart';
import 'package:host_deck/server/core/ssh/ssh_session.dart';
import 'package:host_deck/server/features/systemd/systemd_service_models.dart';

class SystemdService {
  static const _metaMarker = '__HD_SD_META__';
  static const _unitsMarker = '__HD_SD_UNITS__';
  static const _filesMarker = '__HD_SD_FILES__';
  static const int maxUnitFileBytes = 256 * 1024;

  static final RegExp _unitNamePattern = RegExp(r'^[a-zA-Z0-9@_.:-]+$');
  static const Set<String> allowedActions = {
    'start',
    'stop',
    'restart',
    'reload',
    'enable',
    'disable',
  };
  static const Set<String> allowedPriorities = {
    '0',
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    'emerg',
    'alert',
    'crit',
    'err',
    'warning',
    'notice',
    'info',
    'debug',
  };
  static const Set<String> criticalUnits = {
    'sshd.service',
    'ssh.service',
    'systemd-networkd.service',
    'NetworkManager.service',
    'networking.service',
    'systemd-resolved.service',
    'systemd-journald.service',
    'dbus.service',
  };

  static const _showProperties =
      'Id,Description,LoadState,ActiveState,SubState,UnitFileState,'
      'MainPID,MemoryCurrent,CPUUsageNSec,TasksCurrent,FragmentPath,'
      'DropInPaths,ExecStart,User,WorkingDirectory,Restart,'
      'ActiveEnterTimestamp,InactiveEnterTimestamp,Result,CanReload';

  final SshRepository _repository;

  SystemdService(this._repository);

  static SystemdScope parseScope(String? raw) {
    if (raw == null || raw.isEmpty || raw == 'system') {
      return SystemdScope.system;
    }
    if (raw == 'user') {
      return SystemdScope.user;
    }
    throw ArgumentError('无效的作用域：$raw，仅支持 system 或 user。');
  }

  static String validateUnitName(String raw) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty ||
        trimmed.length > 256 ||
        trimmed.contains('..') ||
        !_unitNamePattern.hasMatch(trimmed)) {
      throw ArgumentError('无效的服务名称：$raw');
    }
    return trimmed.endsWith('.service') ? trimmed : '$trimmed.service';
  }

  static String validateAction(String raw) {
    final action = raw.trim().toLowerCase();
    if (!allowedActions.contains(action)) {
      throw ArgumentError('不支持的服务操作：$raw');
    }
    return action;
  }

  static String? validatePriority(String? raw) {
    if (raw == null || raw.trim().isEmpty) return null;
    final value = raw.trim().toLowerCase();
    if (!allowedPriorities.contains(value)) {
      throw ArgumentError('无效的日志级别：$raw');
    }
    return value;
  }

  static bool isCriticalUnit(String unitName) =>
      criticalUnits.contains(unitName);

  static String shellQuote(String value) =>
      "'${value.replaceAll("'", "'\\''")}'";

  Future<SystemdUnitSnapshot> listServices(
    SshSession session, {
    SystemdScope scope = SystemdScope.system,
  }) async {
    final scopeFlag = scope == SystemdScope.user ? '--user' : '';
    final script = _buildListCommand(scopeFlag);
    final output = await _repository.exec(session, script);
    return parseListOutput(output, scope: scope);
  }

  Future<SystemdUnitDetail> getServiceDetail(
    SshSession session,
    String rawUnit, {
    SystemdScope scope = SystemdScope.system,
  }) async {
    final unit = validateUnitName(rawUnit);
    final scopeFlag = scope == SystemdScope.user ? '--user' : '';
    final quotedUnit = shellQuote(unit);
    final command =
        'systemctl $scopeFlag show $quotedUnit --no-pager --property=$_showProperties';
    final result = await _repository.execWithResult(
      session,
      command,
      login: false,
    );
    if (result.exitCode != 0 && result.stdout.trim().isEmpty) {
      throw StateError(
        result.stderr.trim().isNotEmpty
            ? result.stderr.trim()
            : '获取服务详情失败：$unit',
      );
    }
    return parseShowOutput(result.stdout, fallbackName: unit, scope: scope);
  }

  Future<SystemdUnitDetail> performAction(
    SshSession session,
    String rawUnit,
    String rawAction, {
    SystemdScope scope = SystemdScope.system,
  }) async {
    final unit = validateUnitName(rawUnit);
    final action = validateAction(rawAction);
    final quotedUnit = shellQuote(unit);
    final command = scope == SystemdScope.user
        ? 'systemctl --user $action $quotedUnit'
        : _withSystemPrivilege('systemctl $action $quotedUnit');

    final result = await _repository.execWithResult(
      session,
      command,
      login: false,
    );
    if (result.exitCode != 0) {
      throw StateError(_formatPrivilegeError(result, '执行 $action 失败'));
    }

    return getServiceDetail(session, unit, scope: scope);
  }

  Future<void> daemonReload(
    SshSession session, {
    SystemdScope scope = SystemdScope.system,
  }) async {
    final command = scope == SystemdScope.user
        ? 'systemctl --user daemon-reload'
        : _withSystemPrivilege('systemctl daemon-reload');
    final result = await _repository.execWithResult(
      session,
      command,
      login: false,
    );
    if (result.exitCode != 0) {
      throw StateError(_formatPrivilegeError(result, '执行 daemon-reload 失败'));
    }
  }

  Future<SystemdUnitFileContent> readUnitFile(
    SshSession session,
    String rawUnit, {
    SystemdScope scope = SystemdScope.system,
  }) async {
    final unit = validateUnitName(rawUnit);
    final scopeFlag = scope == SystemdScope.user ? '--user' : '';
    final quotedUnit = shellQuote(unit);

    final pathResult = await _repository.execWithResult(
      session,
      'systemctl $scopeFlag show $quotedUnit --property=FragmentPath --value',
      login: false,
    );
    final path = pathResult.stdout.trim();
    if (path.isEmpty) {
      throw StateError('该服务没有对应的 Unit 配置文件（可能为动态生成或临时服务）。');
    }

    final quotedPath = shellQuote(path);
    final readCommand = scope == SystemdScope.user
        ? 'cat $quotedPath'
        : '''
if [ -r $quotedPath ]; then
  cat $quotedPath
elif command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
  sudo -n cat $quotedPath
else
  cat $quotedPath
fi
''';
    final readResult = await _repository.execWithResult(
      session,
      readCommand,
      login: false,
    );
    if (readResult.exitCode != 0) {
      throw StateError(_formatPrivilegeError(readResult, '读取 Unit 文件失败'));
    }

    final writable = await _checkUnitFileWritable(session, path, scope: scope);
    return SystemdUnitFileContent(
      unit: unit,
      path: path,
      content: readResult.stdout,
      writable: writable,
    );
  }

  Future<SystemdUnitFileContent> saveUnitFile(
    SshSession session,
    String rawUnit,
    String content, {
    SystemdScope scope = SystemdScope.system,
    bool reload = true,
  }) async {
    final unit = validateUnitName(rawUnit);
    if (content.trim().isEmpty) {
      throw ArgumentError('Unit 文件内容不能为空。');
    }
    final contentBytes = utf8.encode(content);
    if (contentBytes.length > maxUnitFileBytes) {
      throw ArgumentError('Unit 文件内容超过 256 KiB 上限。');
    }

    final scopeFlag = scope == SystemdScope.user ? '--user' : '';
    final quotedUnit = shellQuote(unit);
    final pathResult = await _repository.execWithResult(
      session,
      'systemctl $scopeFlag show $quotedUnit --property=FragmentPath --value',
      login: false,
    );
    final path = pathResult.stdout.trim();
    if (path.isEmpty || !path.startsWith('/')) {
      throw StateError('无法解析该服务的 Unit 文件路径，禁止写入。');
    }

    final quotedPath = shellQuote(path);
    final writeScript = scope == SystemdScope.user
        ? '''
tmp=\$(mktemp) || exit 1
trap 'rm -f "\$tmp"' EXIT
cat > "\$tmp"
install -m 0644 "\$tmp" $quotedPath
'''
        : '''
tmp=\$(mktemp) || exit 1
trap 'rm -f "\$tmp"' EXIT
cat > "\$tmp"
if [ "\$(id -u)" = "0" ]; then
  install -m 0644 "\$tmp" $quotedPath
elif command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
  sudo -n install -m 0644 "\$tmp" $quotedPath
else
  echo "PERMISSION_DENIED_SUDO_REQUIRED" >&2
  exit 126
fi
''';

    final writeResult = await _repository.execWithResult(
      session,
      writeScript,
      stdin: content,
      login: false,
    );
    if (writeResult.exitCode != 0) {
      throw StateError(_formatPrivilegeError(writeResult, '保存 Unit 文件失败'));
    }

    if (reload) {
      await daemonReload(session, scope: scope);
    }

    return SystemdUnitFileContent(
      unit: unit,
      path: path,
      content: content,
      writable: true,
    );
  }

  Future<SystemdLogSnapshot> getLogs(
    SshSession session,
    String rawUnit, {
    SystemdScope scope = SystemdScope.system,
    int lines = 200,
    String? priority,
  }) async {
    final unit = validateUnitName(rawUnit);
    final clampedLines = lines.clamp(10, 2000);
    final validPriority = validatePriority(priority);
    final command = _buildJournalCommand(
      unit: unit,
      scope: scope,
      lines: clampedLines,
      priority: validPriority,
      follow: false,
    );

    final result = await _repository.execWithResult(
      session,
      command,
      login: false,
      maxOutputBytes: 2 * 1024 * 1024,
    );
    if (result.exitCode != 0 && result.stdout.trim().isEmpty) {
      throw StateError(_formatPrivilegeError(result, '读取服务日志失败'));
    }

    return SystemdLogSnapshot(unit: unit, scope: scope, content: result.stdout);
  }

  Stream<SystemdLogStreamEvent> streamLogs(
    SshSession session,
    String rawUnit, {
    SystemdScope scope = SystemdScope.system,
    int lines = 100,
    String? priority,
  }) {
    final unit = validateUnitName(rawUnit);
    final clampedLines = lines.clamp(0, 1000);
    final validPriority = validatePriority(priority);
    final command = _buildJournalCommand(
      unit: unit,
      scope: scope,
      lines: clampedLines,
      priority: validPriority,
      follow: true,
    );

    late final StreamController<SystemdLogStreamEvent> controller;
    SSHSession? sshSession;
    StreamSubscription<Uint8List>? stdoutSub;
    StreamSubscription<Uint8List>? stderrSub;
    var closed = false;

    Future<void> cleanup({bool closeController = false}) async {
      if (closed) return;
      closed = true;
      await stdoutSub?.cancel();
      await stderrSub?.cancel();
      stdoutSub = null;
      stderrSub = null;
      final active = sshSession;
      sshSession = null;
      if (active != null) {
        try {
          active.kill(SSHSignal.TERM);
        } catch (_) {
          // Channel close below handles servers that ignore signals.
        }
        active.close();
      }
      if (closeController && !controller.isClosed) {
        await controller.close();
      }
    }

    controller = StreamController<SystemdLogStreamEvent>(
      onListen: () async {
        try {
          final opened = await session.runOperation(
            () => session.client.execute('/bin/sh -c ${shellQuote(command)}'),
          );
          if (closed) {
            try {
              opened.kill(SSHSignal.TERM);
            } catch (_) {}
            opened.close();
            return;
          }
          sshSession = opened;
          controller.add(const SystemdLogStreamEvent('connected', ''));

          stdoutSub = opened.stdout.listen(
            (chunk) {
              if (!closed && !controller.isClosed) {
                controller.add(
                  SystemdLogStreamEvent(
                    'log',
                    utf8.decode(chunk, allowMalformed: true),
                  ),
                );
              }
            },
            onError: (Object error) {
              if (!closed && !controller.isClosed) {
                controller.add(SystemdLogStreamEvent('error', '$error'));
              }
            },
          );
          stderrSub = opened.stderr.listen((chunk) {
            if (!closed && !controller.isClosed) {
              final text = utf8.decode(chunk, allowMalformed: true);
              if (text.trim().isNotEmpty) {
                controller.add(SystemdLogStreamEvent('log', text));
              }
            }
          });

          await opened.done;
          if (!closed && !controller.isClosed) {
            controller.add(const SystemdLogStreamEvent('done', ''));
          }
          await cleanup(closeController: true);
        } catch (error) {
          if (!closed && !controller.isClosed) {
            controller.add(SystemdLogStreamEvent('error', error.toString()));
          }
          await cleanup(closeController: true);
        }
      },
      onCancel: () => cleanup(),
    );

    return controller.stream;
  }

  Future<bool> _checkUnitFileWritable(
    SshSession session,
    String path, {
    required SystemdScope scope,
  }) async {
    final quotedPath = shellQuote(path);
    final command = scope == SystemdScope.user
        ? '[ -w $quotedPath ] && echo 1 || echo 0'
        : '''
if [ "\$(id -u)" = "0" ] || [ -w $quotedPath ]; then
  echo 1
elif command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
  echo 1
else
  echo 0
fi
''';
    final result = await _repository.execWithResult(
      session,
      command,
      login: false,
    );
    return result.stdout.trim() == '1';
  }

  static String _buildJournalCommand({
    required String unit,
    required SystemdScope scope,
    required int lines,
    required String? priority,
    required bool follow,
  }) {
    final args = <String>[
      'journalctl',
      if (scope == SystemdScope.user) '--user',
      '-u',
      shellQuote(unit),
      '-n',
      '$lines',
      if (follow) '-f',
      '--no-pager',
      '--output=short-iso',
      if (priority != null) ...['-p', shellQuote(priority)],
    ];
    final joined = args.join(' ');
    if (scope == SystemdScope.user) {
      return joined;
    }
    return '''
if [ "\$(id -u)" = "0" ]; then
  $joined
elif command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
  sudo -n $joined
else
  $joined
fi
''';
  }

  static String _withSystemPrivilege(String innerCommand) {
    return '''
if [ "\$(id -u)" = "0" ]; then
  $innerCommand
elif command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
  sudo -n $innerCommand
else
  echo "PERMISSION_DENIED_SUDO_REQUIRED" >&2
  exit 126
fi
''';
  }

  static String _formatPrivilegeError(SshExecResult result, String fallback) {
    final stderr = result.stderr.trim();
    if (stderr.contains('PERMISSION_DENIED_SUDO_REQUIRED') ||
        stderr.contains('Interactive authentication required') ||
        stderr.contains('Access denied')) {
      return '权限不足：当前 SSH 用户非 root 且未配置免密 sudo。';
    }
    if (stderr.isNotEmpty) {
      return stderr;
    }
    final stdout = result.stdout.trim();
    return stdout.isNotEmpty ? stdout : fallback;
  }

  static SystemdUnitSnapshot parseListOutput(
    String output, {
    required SystemdScope scope,
  }) {
    final metaIndex = output.indexOf(_metaMarker);
    final unitsIndex = output.indexOf(_unitsMarker);
    final filesIndex = output.indexOf(_filesMarker);

    if (metaIndex == -1 || unitsIndex == -1 || unitsIndex < metaIndex) {
      throw StateError('无法解析远端 systemd 服务列表输出。');
    }

    final metaSection = output
        .substring(metaIndex + _metaMarker.length, unitsIndex)
        .trim();
    final unitsSection = filesIndex != -1 && filesIndex > unitsIndex
        ? output.substring(unitsIndex + _unitsMarker.length, filesIndex)
        : output.substring(unitsIndex + _unitsMarker.length);
    final filesSection = filesIndex != -1 && filesIndex > unitsIndex
        ? output.substring(filesIndex + _filesMarker.length)
        : '';

    final meta = <String, String>{};
    for (final line in metaSection.split('\n')) {
      final idx = line.indexOf('=');
      if (idx <= 0) continue;
      meta[line.substring(0, idx).trim()] = line.substring(idx + 1).trim();
    }

    final isRoot = meta['uid'] == '0';
    final usedSudo = meta['used_sudo'] == '1';
    final hasSystemctl = meta['has_systemctl'] == '1';
    final hasSystemd = meta['has_systemd'] == '1';
    final userBusReady = meta['user_bus_ready'] != '0';
    final canManage = scope == SystemdScope.user || isRoot || usedSudo;

    if (!hasSystemctl || !hasSystemd) {
      return SystemdUnitSnapshot(
        available: false,
        unavailableReason: !hasSystemctl
            ? '目标主机未安装 systemctl。'
            : '目标主机未以 systemd 作为初始化系统（常见于容器或 Alpine/BSD 主机）。',
        scope: scope,
        isRoot: isRoot,
        usedSudo: usedSudo,
        canManage: canManage,
        items: const [],
      );
    }

    if (scope == SystemdScope.user && !userBusReady) {
      return SystemdUnitSnapshot(
        available: false,
        unavailableReason: '当前用户未启动用户级 systemd 会话总线（systemctl --user 不可用）。',
        scope: scope,
        isRoot: isRoot,
        usedSudo: usedSudo,
        canManage: canManage,
        items: const [],
      );
    }

    final unitFileStates = <String, String>{};
    for (final rawLine in filesSection.split('\n')) {
      final line = rawLine.trim();
      if (line.isEmpty) continue;
      final parts = line.split(RegExp(r'\s+'));
      if (parts.length < 2) continue;
      final name = parts[0];
      if (!name.endsWith('.service') || name.endsWith('@.service')) continue;
      unitFileStates[name] = parts[1];
    }

    final merged = <String, SystemdUnitSummary>{};
    for (final rawLine in unitsSection.split('\n')) {
      final line = rawLine.trim();
      if (line.isEmpty) continue;
      final match = RegExp(
        r'^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)(?:\s+(.*))?$',
      ).firstMatch(line);
      if (match == null) continue;
      final name = match.group(1)!;
      if (!name.endsWith('.service')) continue;
      final loadState = match.group(2)!;
      final activeState = match.group(3)!;
      final subState = match.group(4)!;
      final description = (match.group(5) ?? '').trim();

      merged[name] = SystemdUnitSummary(
        name: name,
        loadState: loadState,
        activeState: activeState,
        subState: subState,
        unitFileState: unitFileStates[name] ?? 'unknown',
        description: description,
        isCritical: isCriticalUnit(name),
      );
    }

    // Include installed-but-unloaded unit files so disabled services are manageable.
    for (final entry in unitFileStates.entries) {
      if (merged.containsKey(entry.key)) continue;
      merged[entry.key] = SystemdUnitSummary(
        name: entry.key,
        loadState: 'loaded',
        activeState: 'inactive',
        subState: 'dead',
        unitFileState: entry.value,
        description: '',
        isCritical: isCriticalUnit(entry.key),
      );
    }

    final items = merged.values.toList()..sort(_compareUnitSummary);

    return SystemdUnitSnapshot(
      available: true,
      scope: scope,
      isRoot: isRoot,
      usedSudo: usedSudo,
      canManage: canManage,
      items: items,
    );
  }

  static SystemdUnitDetail parseShowOutput(
    String output, {
    required String fallbackName,
    required SystemdScope scope,
  }) {
    final props = <String, String>{};
    for (final rawLine in output.split('\n')) {
      final line = rawLine.trimRight();
      final idx = line.indexOf('=');
      if (idx <= 0) continue;
      final key = line.substring(0, idx).trim();
      final value = line.substring(idx + 1).trim();
      props[key] = value;
    }

    final name = (props['Id']?.isNotEmpty ?? false)
        ? props['Id']!
        : fallbackName;
    final fragmentPath = _nonEmptyOrNull(props['FragmentPath']);
    final dropInRaw = props['DropInPaths'] ?? '';
    final dropInPaths = dropInRaw
        .split(RegExp(r'\s+'))
        .map((item) => item.trim())
        .where((item) => item.isNotEmpty)
        .toList();

    final rawPid = int.tryParse(props['MainPID'] ?? '');
    final mainPid = rawPid != null && rawPid > 0 ? rawPid : null;

    final isCustom =
        fragmentPath != null &&
        (fragmentPath.startsWith('/etc/systemd/system/') ||
            (scope == SystemdScope.user &&
                fragmentPath.contains('/.config/systemd/user/')));

    return SystemdUnitDetail(
      name: name,
      description: props['Description'] ?? '',
      loadState: props['LoadState'] ?? 'unknown',
      activeState: props['ActiveState'] ?? 'unknown',
      subState: props['SubState'] ?? 'unknown',
      unitFileState: props['UnitFileState'] ?? 'unknown',
      mainPid: mainPid,
      memoryCurrentBytes: _parseOptionalUint64(props['MemoryCurrent']),
      cpuUsageNsec: _parseOptionalUint64(props['CPUUsageNSec']),
      tasksCurrent: _parseOptionalUint64(props['TasksCurrent']),
      fragmentPath: fragmentPath,
      dropInPaths: dropInPaths,
      execStart: _cleanExecStart(props['ExecStart']),
      user: _nonEmptyOrNull(props['User']),
      workingDirectory: _nonEmptyOrNull(props['WorkingDirectory']),
      restartPolicy: _nonEmptyOrNull(props['Restart']),
      activeEnterTimestamp: _nonEmptyOrNull(props['ActiveEnterTimestamp']),
      inactiveEnterTimestamp: _nonEmptyOrNull(props['InactiveEnterTimestamp']),
      result: _nonEmptyOrNull(props['Result']),
      canReload: props['CanReload'] == 'yes',
      isCustom: isCustom,
      isCritical: isCriticalUnit(name),
    );
  }

  static int _compareUnitSummary(
    SystemdUnitSummary left,
    SystemdUnitSummary right,
  ) {
    final leftRank = _statusSortRank(left.activeState);
    final rightRank = _statusSortRank(right.activeState);
    if (leftRank != rightRank) return leftRank.compareTo(rightRank);
    return left.name.toLowerCase().compareTo(right.name.toLowerCase());
  }

  static int _statusSortRank(String activeState) {
    switch (activeState) {
      case 'failed':
        return 0;
      case 'active':
        return 1;
      case 'activating':
      case 'reloading':
      case 'deactivating':
        return 2;
      default:
        return 3;
    }
  }

  static String? _nonEmptyOrNull(String? value) {
    if (value == null) return null;
    final trimmed = value.trim();
    return trimmed.isEmpty ? null : trimmed;
  }

  static int? _parseOptionalUint64(String? raw) {
    if (raw == null) return null;
    final trimmed = raw.trim();
    if (trimmed.isEmpty ||
        trimmed == '[not set]' ||
        trimmed == 'infinity' ||
        trimmed == '18446744073709551615') {
      return null;
    }
    final parsed = int.tryParse(trimmed);
    if (parsed == null || parsed < 0) return null;
    return parsed;
  }

  static String? _cleanExecStart(String? raw) {
    final trimmed = _nonEmptyOrNull(raw);
    if (trimmed == null) return null;
    final argvMatch = RegExp(r'argv\[\]=([^;]+)').firstMatch(trimmed);
    if (argvMatch != null) {
      return argvMatch.group(1)!.trim();
    }
    return trimmed;
  }

  static String _buildListCommand(String scopeFlag) {
    final isUser = scopeFlag == '--user';
    return '''
uid=\$(id -u 2>/dev/null || echo -1)
used_sudo=0
if [ "\$uid" != "0" ] && command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
  used_sudo=1
fi
has_systemctl=0
if command -v systemctl >/dev/null 2>&1; then
  has_systemctl=1
fi
has_systemd=0
if [ -d /run/systemd/system ]; then
  has_systemd=1
fi
user_bus_ready=1
${isUser ? '''
if [ "\$has_systemctl" = "1" ] && [ "\$has_systemd" = "1" ]; then
  if ! systemctl --user list-units --type=service --no-pager --no-legend >/dev/null 2>&1; then
    user_bus_ready=0
  fi
fi
''' : ''}
printf '__HD_SD_META__\\nuid=%s\\nused_sudo=%s\\nhas_systemctl=%s\\nhas_systemd=%s\\nuser_bus_ready=%s\\n__HD_SD_UNITS__\\n' "\$uid" "\$used_sudo" "\$has_systemctl" "\$has_systemd" "\$user_bus_ready"
if [ "\$has_systemctl" = "1" ] && [ "\$has_systemd" = "1" ] && [ "\$user_bus_ready" = "1" ]; then
  systemctl $scopeFlag list-units --type=service --all --no-pager --no-legend --plain 2>/dev/null || true
fi
printf '\\n__HD_SD_FILES__\\n'
if [ "\$has_systemctl" = "1" ] && [ "\$has_systemd" = "1" ] && [ "\$user_bus_ready" = "1" ]; then
  systemctl $scopeFlag list-unit-files --type=service --no-pager --no-legend --plain 2>/dev/null || true
fi
''';
  }
}
