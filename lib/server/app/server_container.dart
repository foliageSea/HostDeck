import 'dart:io';

import 'package:get_it/get_it.dart';
import 'package:logging/logging.dart';
import 'package:path/path.dart' as p;

import 'package:host_deck/server/core/database/database_service.dart';
import 'package:host_deck/server/core/ssh/shared_ssh_session_resolver.dart';
import 'package:host_deck/server/core/ssh/shell_invocation.dart';
import 'package:host_deck/server/core/ssh/ssh_repository.dart';
import 'package:host_deck/server/core/ssh/ssh_service.dart';
import 'package:host_deck/server/features/agent/agent_controller.dart';
import 'package:host_deck/server/features/access/access_controller.dart';
import 'package:host_deck/server/features/access/access_auth_service.dart';
import 'package:host_deck/server/features/access/access_secret_store.dart';
import 'package:host_deck/server/features/agent/agent_service.dart';
import 'package:host_deck/server/features/ai_agent/ai_agent_controller.dart';
import 'package:host_deck/server/features/ai_agent/ai_agent_cron_tool_service.dart';
import 'package:host_deck/server/features/ai_agent/ai_agent_chat_model.dart';
import 'package:host_deck/server/features/ai_agent/ai_agent_operation_log_tool_service.dart';
import 'package:host_deck/server/features/ai_agent/ai_agent_mcp_service.dart';
import 'package:host_deck/server/features/ai_agent/ai_agent_repository.dart';
import 'package:host_deck/server/features/ai_agent/ai_agent_run_manager.dart';
import 'package:host_deck/server/features/ai_agent/ai_agent_secret_store.dart';
import 'package:host_deck/server/features/ai_agent/ai_agent_settings_service.dart';
import 'package:host_deck/server/features/ai_agent/ai_agent_skill_service.dart';
import 'package:host_deck/server/features/ai_agent/ai_agent_skill_repository.dart';
import 'package:host_deck/server/features/ai_agent/ai_agent_tool_service.dart';
import 'package:host_deck/server/features/auth/auth_controller.dart';
import 'package:host_deck/server/features/code_server/code_server_controller.dart';
import 'package:host_deck/server/features/code_server/code_server_manager.dart';
import 'package:host_deck/server/features/code_server/code_server_models.dart';
import 'package:host_deck/server/features/code_server/code_server_proxy.dart';
import 'package:host_deck/server/features/port_forwards/port_forward_http_proxy.dart';
import 'package:host_deck/server/features/code_server/ide_package_store.dart';
import 'package:host_deck/server/features/code_server/remote_ide_provider.dart';
import 'package:host_deck/server/features/crontabs/cron_task_controller.dart';
import 'package:host_deck/server/features/crontabs/cron_task_repository.dart';
import 'package:host_deck/server/features/crontabs/cron_task_service.dart';
import 'package:host_deck/server/features/docker/docker_config_service.dart';
import 'package:host_deck/server/features/docker/docker_container_service.dart';
import 'package:host_deck/server/features/docker/docker_compose_service.dart';
import 'package:host_deck/server/features/docker/docker_controller.dart';
import 'package:host_deck/server/features/docker/docker_engine_mapper.dart';
import 'package:host_deck/server/features/docker/docker_engine_repository.dart';
import 'package:host_deck/server/features/docker/docker_image_service.dart';
import 'package:host_deck/server/features/docker/docker_resource_service.dart';
import 'package:host_deck/server/features/docker/docker_registry_repository.dart';
import 'package:host_deck/server/features/docker/docker_socket_tunnel_service.dart';
import 'package:host_deck/server/features/files/file_controller.dart';
import 'package:host_deck/server/features/files/file_service.dart';
import 'package:host_deck/server/features/files/file_sidecar_executor.dart';
import 'package:host_deck/server/features/files/file_task_manager.dart';
import 'package:host_deck/server/features/files/file_task_repository.dart';
import 'package:host_deck/server/features/firewall/firewall_controller.dart';
import 'package:host_deck/server/features/firewall/firewall_service.dart';
import 'package:host_deck/server/features/logs/server_log_controller.dart';
import 'package:host_deck/server/features/logs/server_log_service.dart';
import 'package:host_deck/server/features/operation_logs/operation_log_controller.dart';
import 'package:host_deck/server/features/operation_logs/operation_log_repository.dart';
import 'package:host_deck/server/features/operation_logs/operation_log_service.dart';
import 'package:host_deck/server/features/port_forwards/port_forward_controller.dart';
import 'package:host_deck/server/features/port_forwards/port_forward_repository.dart';
import 'package:host_deck/server/features/port_forwards/port_forward_service.dart';
import 'package:host_deck/server/features/port_forwards/secure_browser_tunnel_controller.dart';
import 'package:host_deck/server/features/port_forwards/secure_browser_tunnel_service.dart';
import 'package:host_deck/server/features/port_forwards/chrome_launcher.dart';
import 'package:host_deck/server/features/ports/port_controller.dart';
import 'package:host_deck/server/features/ports/port_service.dart';
import 'package:host_deck/server/features/processes/process_controller.dart';
import 'package:host_deck/server/features/processes/process_service.dart';
import 'package:host_deck/server/features/runtime/runtime_controller.dart';
import 'package:host_deck/server/features/servers/server_controller.dart';
import 'package:host_deck/server/features/servers/server_repository.dart';
import 'package:host_deck/server/features/server_metrics/server_metrics_controller.dart';
import 'package:host_deck/server/features/server_metrics/server_metrics_service.dart';
import 'package:host_deck/server/features/settings/log_export_service.dart';
import 'package:host_deck/server/features/settings/backend_ports_service.dart';
import 'package:host_deck/server/features/settings/tls_service.dart';
import 'package:host_deck/server/features/settings/settings_controller.dart';
import 'package:host_deck/server/features/system/monitor_history_service.dart';
import 'package:host_deck/server/features/system/monitor_service.dart';
import 'package:host_deck/server/features/system/system_controller.dart';
import 'package:host_deck/server/features/systemd/systemd_controller.dart';
import 'package:host_deck/server/features/systemd/systemd_service.dart';
import 'package:host_deck/server/features/terminal/terminal_controller.dart';
import 'package:host_deck/server/features/terminal/terminal_snippet_repository.dart';
import 'package:host_deck/server/routes/api_routes.dart';
import 'package:host_deck/utils/app_settings.dart';
import 'package:host_deck/utils/runtime_paths.dart';

class ServerContainer {
  final GetIt _getIt;
  final DatabaseService databaseService;
  final PortForwardService portForwardService;
  final SecureBrowserTunnelService secureBrowserTunnelService;
  final DockerSocketTunnelService dockerSocketTunnelService;
  final ApiRoutes apiRoutes;
  final SshService sshService;
  final AccessAuthService accessService;
  final OperationLogService operationLogService;
  final PortForwardRepository portForwardRepository;
  final ServerRepository serverRepository;
  final CodeServerManager codeServerManager;
  final CodeServerProxy codeServerProxy;
  final PortForwardHttpProxy portForwardHttpProxy;

  ServerContainer._({
    required GetIt getIt,
    required this.databaseService,
    required this.portForwardService,
    required this.secureBrowserTunnelService,
    required this.dockerSocketTunnelService,
    required this.apiRoutes,
    required this.sshService,
    required this.accessService,
    required this.operationLogService,
    required this.portForwardRepository,
    required this.serverRepository,
    required this.codeServerManager,
    required this.codeServerProxy,
    required this.portForwardHttpProxy,
  }) : _getIt = getIt;

  static Future<ServerContainer> create({
    required String? dataDir,
    String? logDir,
    Future<void> Function()? flushLogs,
    required Logger log,
    String? adminPassword,
    String? apiToken,
    String? totpSecret,
    bool secureCookies = false,
    TlsService? tlsService,
    required ServerLogService logService,
    ChromeLauncher? chromeLauncher,
    required String Function() serverHost,
    required int Function() serverPort,
  }) async {
    AppSettings.configure(dataDir: dataDir);
    final getIt = GetIt.asNewInstance();
    getIt.registerSingleton<ServerLogService>(logService);

    getIt.registerSingletonAsync<DatabaseService>(() async {
      final databaseService = DatabaseService(dataDir: dataDir);
      try {
        await databaseService.init();
        log.info('Database initialized.');
      } catch (e) {
        log.severe('Database initialization failed: $e');
      }
      return databaseService;
    });
    getIt.registerLazySingleton<ShellInvocationResolver>(() {
      final resolver = ShellInvocationResolver();
      // Cache entries are keyed by connection id, so drop them when the
      // connection goes away instead of leaking one entry per reconnect.
      getIt<SshService>().addDisconnectListener(resolver.invalidate);
      return resolver;
    });
    getIt.registerLazySingleton<SshRepository>(
      () => SshRepository(
        shellInvocationResolver: getIt<ShellInvocationResolver>(),
      ),
    );
    getIt.registerLazySingleton<SshService>(
      SshService.new,
      dispose: (service) => service.dispose(),
    );
    getIt.registerSingletonAsync<AiAgentSecretStore>(() async {
      final store = AiAgentSecretStore(dataDir: dataDir);
      await store.init();
      return store;
    });
    final accessSecretStore = AccessSecretStore(dataDir: dataDir);
    await accessSecretStore.init();
    getIt.registerSingleton<AccessSecretStore>(accessSecretStore);
    getIt.registerLazySingleton<AccessAuthService>(
      () => AccessAuthService(
        password: adminPassword,
        apiToken: apiToken,
        totpSecret: totpSecret,
        secretStore: getIt<AccessSecretStore>(),
        secureCookies: secureCookies,
      ),
    );
    getIt.registerLazySingleton<ServerRepository>(
      () => ServerRepository(getIt<DatabaseService>()),
    );
    getIt.registerLazySingleton<PortForwardRepository>(
      () => PortForwardRepository(getIt<DatabaseService>()),
    );
    getIt.registerLazySingleton<OperationLogRepository>(
      () => OperationLogRepository(getIt<DatabaseService>()),
    );
    getIt.registerLazySingleton<TerminalSnippetRepository>(
      () => TerminalSnippetRepository(getIt<DatabaseService>()),
    );
    getIt.registerLazySingleton<CronTaskRepository>(
      () => CronTaskRepository(getIt<DatabaseService>()),
    );
    getIt.registerLazySingleton<OperationLogService>(
      () => OperationLogService(getIt<OperationLogRepository>()),
    );
    getIt.registerLazySingleton<AiAgentRepository>(
      () => AiAgentRepository(getIt<DatabaseService>()),
    );
    getIt.registerLazySingleton<AiAgentSettingsService>(
      () => AiAgentSettingsService(
        getIt<AiAgentRepository>(),
        getIt<AiAgentSecretStore>(),
      ),
      dispose: (service) => service.oauth.dispose(),
    );
    getIt.registerLazySingleton<AiAgentMcpRepository>(
      () => AiAgentMcpRepository(
        getIt<DatabaseService>(),
        getIt<AiAgentSecretStore>(),
      ),
    );
    getIt.registerLazySingleton<AiAgentMcpClient>(AiAgentMcpClient.new);
    getIt.registerLazySingleton<AiAgentModelFactory>(PiAiAgentModelFactory.new);
    getIt.registerLazySingleton<MonitorHistoryService>(
      MonitorHistoryService.new,
    );
    getIt.registerLazySingleton<MonitorService>(
      () => MonitorService(getIt<SshRepository>()),
    );
    getIt.registerLazySingleton<ServerMetricsService>(
      ServerMetricsService.new,
      dispose: (service) => service.dispose(),
    );
    getIt.registerLazySingleton<CronTaskService>(
      () =>
          CronTaskService(getIt<SshRepository>(), getIt<CronTaskRepository>()),
    );
    getIt.registerLazySingleton<AgentService>(
      () => AgentService(getIt<SshRepository>()),
    );
    getIt.registerLazySingleton<FileService>(
      () => FileService(getIt<SshRepository>()),
    );
    getIt.registerLazySingleton<FileTaskRepository>(
      () => FileTaskRepository(getIt<DatabaseService>()),
    );
    getIt.registerLazySingleton<FileTaskManager>(
      () => FileTaskManager(
        getIt<SshService>(),
        getIt<SshRepository>(),
        getIt<FileTaskRepository>(),
        sidecar: SshFileSidecarExecutor(getIt<SshRepository>()),
      ),
      dispose: (manager) => manager.dispose(),
    );
    getIt.registerLazySingleton<DockerSocketTunnelService>(
      DockerSocketTunnelService.new,
    );
    getIt.registerLazySingleton<DockerEngineRepository>(
      () => DockerEngineRepository(
        tunnelService: getIt<DockerSocketTunnelService>(),
      ),
      dispose: (repository) => repository.close(),
    );
    getIt.registerLazySingleton<DockerEngineMapper>(DockerEngineMapper.new);
    getIt.registerLazySingleton<DockerComposeService>(() {
      final service = DockerComposeService(
        getIt<SshRepository>(),
        shellInvocationResolver: getIt<ShellInvocationResolver>(),
      );
      // The composed command cache is per connection too; forget it on close.
      getIt<SshService>().addDisconnectListener(service.invalidateCache);
      return service;
    });
    getIt.registerLazySingleton<DockerRegistryRepository>(
      () => DockerRegistryRepository(getIt<DatabaseService>()),
    );
    getIt.registerLazySingleton<DockerConfigService>(
      () => DockerConfigService(
        getIt<SshRepository>(),
        getIt<DockerRegistryRepository>(),
      ),
    );
    getIt.registerLazySingleton<DockerContainerService>(
      () => DockerContainerService(
        getIt<DockerEngineRepository>(),
        getIt<DockerEngineMapper>(),
      ),
    );
    getIt.registerLazySingleton<DockerImageService>(
      () => DockerImageService(
        getIt<DockerEngineRepository>(),
        getIt<DockerEngineMapper>(),
      ),
    );
    getIt.registerLazySingleton<DockerResourceService>(
      () => DockerResourceService(
        getIt<DockerEngineRepository>(),
        getIt<DockerEngineMapper>(),
      ),
    );
    getIt.registerLazySingleton<ProcessService>(
      () => ProcessService(getIt<SshRepository>()),
    );
    getIt.registerLazySingleton<PortService>(
      () => PortService(
        getIt<SshRepository>(),
        dockerContainerService: getIt<DockerContainerService>(),
      ),
    );
    getIt.registerLazySingleton<SystemdService>(
      () => SystemdService(getIt<SshRepository>()),
    );
    getIt.registerLazySingleton<FirewallService>(
      () => FirewallService(getIt<SshRepository>()),
    );
    getIt.registerLazySingleton<SharedSshSessionResolver>(
      () => SharedSshSessionResolver(
        getIt<SshService>(),
        type: SharedSshSessionType.sftp,
        purpose: SshSessionPurpose.aiAgent,
      ),
    );
    getIt.registerLazySingleton<AiAgentToolService>(
      () => AiAgentToolService(
        getIt<SharedSshSessionResolver>(),
        getIt<AgentService>(),
        getIt<MonitorService>(),
        getIt<ProcessService>(),
        getIt<OperationLogService>(),
        getIt<PortForwardRepository>(),
        getIt<PortForwardService>(),
      ),
    );
    getIt.registerLazySingleton<AiAgentCronToolService>(
      () => AiAgentCronToolService(
        getIt<AiAgentToolService>(),
        getIt<SshService>(),
        getIt<SharedSshSessionResolver>(),
        getIt<CronTaskService>(),
        getIt<CronTaskRepository>(),
        getIt<OperationLogService>(),
      ),
    );
    getIt.registerLazySingleton<AiAgentOperationLogToolService>(
      () => AiAgentOperationLogToolService(
        getIt<AiAgentCronToolService>(),
        getIt<OperationLogRepository>(),
        getIt<OperationLogService>(),
      ),
    );
    getIt.registerLazySingleton<AiAgentMcpToolService>(
      () => AiAgentMcpToolService(
        getIt<AiAgentOperationLogToolService>(),
        getIt<AiAgentMcpRepository>(),
        getIt<AiAgentMcpClient>(),
        getIt<OperationLogService>(),
      ),
    );
    getIt.registerLazySingleton<AiAgentSkillService>(
      () => AiAgentSkillService(
        getIt<SharedSshSessionResolver>(),
        getIt<AiAgentSkillRepository>(),
      ),
    );
    getIt.registerLazySingleton<AiAgentSkillRepository>(
      () => AiAgentSkillRepository(getIt<DatabaseService>()),
    );
    getIt.registerLazySingleton<AiAgentRunManager>(
      () => AiAgentRunManager(
        getIt<AiAgentRepository>(),
        getIt<AiAgentSettingsService>(),
        getIt<AiAgentModelFactory>(),
        getIt<AiAgentMcpToolService>(),
        getIt<SshService>(),
      ),
      dispose: (manager) => manager.dispose(),
    );
    getIt.registerLazySingleton<PortForwardService>(
      () => PortForwardService(
        getIt<SshService>(),
        onRunningChanged: getIt<PortForwardRepository>().setEnabled,
      ),
    );
    getIt.registerLazySingleton<SecureBrowserTunnelService>(
      () => SecureBrowserTunnelService(getIt<SshService>()),
    );
    getIt.registerLazySingleton<PortForwardHttpProxy>(
      () => PortForwardHttpProxy(
        service: getIt<PortForwardService>(),
        accessService: getIt<AccessAuthService>(),
      ),
      dispose: (proxy) => proxy.dispose(),
    );
    getIt.registerLazySingleton<LogExportService>(
      () => LogExportService(
        logDirectory: logDir == null ? null : Directory(logDir),
        flushLogs: flushLogs,
        log: log,
      ),
    );
    getIt.registerSingletonAsync<IdePackageStore>(() async {
      final dir = await RuntimePaths.resolveDataDirectory(
        overridePath: dataDir,
      );
      final storeDir = Directory(p.join(dir.path, 'code-server'));
      await storeDir.create(recursive: true);
      return IdePackageStore(storeDir);
    });
    getIt.registerLazySingleton<RemoteIdeProvider>(
      () => SshRemoteIdeProvider(getIt<SshService>(), getIt<SshRepository>()),
    );
    getIt.registerLazySingleton<CodeServerManager>(
      () => CodeServerManager(
        sshService: getIt<SshService>(),
        provider: getIt<RemoteIdeProvider>(),
        packages: getIt<IdePackageStore>(),
      ),
      dispose: (manager) => manager.dispose(),
    );
    getIt.registerLazySingleton<CodeServerProxy>(
      () => CodeServerProxy(
        resolver: getIt<CodeServerManager>(),
        accessService: getIt<AccessAuthService>(),
      ),
      dispose: (proxy) => proxy.dispose(),
    );
    getIt.registerLazySingleton<BackendPortsService>(
      () => BackendPortsService(
        serverHost: serverHost,
        serverPort: serverPort,
        serverScheme: () => tlsService?.scheme ?? 'http',
        portForwardService: getIt<PortForwardService>(),
        secureBrowserTunnelService: getIt<SecureBrowserTunnelService>(),
        dockerSocketTunnelService: getIt<DockerSocketTunnelService>(),
        codeServerManager: getIt<CodeServerManager>(),
      ),
    );
    getIt.registerLazySingleton<ApiRoutes>(
      () => ApiRoutes(
        accessController: AccessController(getIt<AccessAuthService>()),
        authController: AuthController(
          getIt<SshService>(),
          getIt<MonitorHistoryService>(),
          getIt<ServerRepository>(),
        ),
        agentController: AgentController(
          getIt<SshService>(),
          getIt<AgentService>(),
        ),
        aiAgentController: AiAgentController(
          getIt<AiAgentRepository>(),
          getIt<AiAgentSettingsService>(),
          getIt<AiAgentModelFactory>(),
          getIt<AiAgentRunManager>(),
          getIt<SshService>(),
          getIt<AiAgentSkillService>(),
          getIt<AiAgentSkillRepository>(),
          getIt<AiAgentMcpRepository>(),
          getIt<AiAgentMcpClient>(),
          getIt<SharedSshSessionResolver>(),
          getIt<AiAgentMcpToolService>(),
        ),
        systemController: SystemController(
          getIt<SshService>(),
          getIt<MonitorService>(),
          getIt<MonitorHistoryService>(),
        ),
        fileController: FileController(
          getIt<SshService>(),
          getIt<FileService>(),
          getIt<FileTaskManager>(),
        ),
        firewallController: FirewallController(
          getIt<SshService>(),
          getIt<FirewallService>(),
        ),
        operationLogController: OperationLogController(
          getIt<OperationLogRepository>(),
        ),
        serverLogController: ServerLogController(getIt<ServerLogService>()),
        terminalController: TerminalController(
          getIt<SshService>(),
          getIt<TerminalSnippetRepository>(),
        ),
        serverController: ServerController(getIt<ServerRepository>()),
        dockerController: DockerController(
          getIt<SshService>(),
          getIt<DockerContainerService>(),
          getIt<DockerImageService>(),
          getIt<DockerResourceService>(),
          getIt<DockerComposeService>(),
          getIt<DockerConfigService>(),
        ),
        cronTaskController: CronTaskController(
          getIt<SshService>(),
          getIt<CronTaskRepository>(),
          getIt<CronTaskService>(),
        ),
        portController: PortController(
          getIt<SshService>(),
          getIt<PortService>(),
        ),
        processController: ProcessController(
          getIt<SshService>(),
          getIt<ProcessService>(),
        ),
        systemdController: SystemdController(
          getIt<SshService>(),
          getIt<SystemdService>(),
        ),
        runtimeController: RuntimeController(getIt<SshService>()),
        serverMetricsController: ServerMetricsController(
          getIt<ServerMetricsService>(),
        ),
        settingsController: SettingsController(
          getIt<LogExportService>(),
          backendPortsService: getIt<BackendPortsService>(),
          tlsService: tlsService,
        ),
        portForwardController: PortForwardController(
          getIt<PortForwardRepository>(),
          getIt<PortForwardService>(),
        ),
        secureBrowserTunnelController: SecureBrowserTunnelController(
          getIt<SecureBrowserTunnelService>(),
          chromeLauncher: chromeLauncher,
        ),
        codeServerController: CodeServerController(
          manager: getIt<CodeServerManager>(),
          packages: getIt<IdePackageStore>(),
          sshService: getIt<SshService>(),
        ),
      ),
    );

    await getIt.allReady();
    getIt<PortForwardRepository>().setAllDisabled();

    return ServerContainer._(
      getIt: getIt,
      databaseService: getIt<DatabaseService>(),
      portForwardService: getIt<PortForwardService>(),
      secureBrowserTunnelService: getIt<SecureBrowserTunnelService>(),
      dockerSocketTunnelService: getIt<DockerSocketTunnelService>(),
      accessService: getIt<AccessAuthService>(),
      operationLogService: getIt<OperationLogService>(),
      portForwardRepository: getIt<PortForwardRepository>(),
      serverRepository: getIt<ServerRepository>(),
      codeServerManager: getIt<CodeServerManager>(),
      codeServerProxy: getIt<CodeServerProxy>(),
      portForwardHttpProxy: getIt<PortForwardHttpProxy>(),
      apiRoutes: getIt<ApiRoutes>(),
      sshService: getIt<SshService>(),
    );
  }

  Future<void> dispose() async {
    await dockerSocketTunnelService.stopAll();
    await secureBrowserTunnelService.stopAll();
    await portForwardService.stopAll();
    await _getIt.reset(dispose: true);
    databaseService.close();
  }
}
