import 'package:shelf_router/shelf_router.dart';

import 'package:host_deck/server/features/auth/auth_controller.dart';
import 'package:host_deck/server/features/code_server/code_server_controller.dart';
import 'package:host_deck/server/features/access/access_controller.dart';
import 'package:host_deck/server/features/agent/agent_controller.dart';
import 'package:host_deck/server/features/ai_agent/ai_agent_controller.dart';
import 'package:host_deck/server/features/docker/docker_controller.dart';
import 'package:host_deck/server/features/crontabs/cron_task_controller.dart';
import 'package:host_deck/server/features/files/file_controller.dart';
import 'package:host_deck/server/features/firewall/firewall_controller.dart';
import 'package:host_deck/server/features/logs/server_log_controller.dart';
import 'package:host_deck/server/features/operation_logs/operation_log_controller.dart';
import 'package:host_deck/server/features/port_forwards/port_forward_controller.dart';
import 'package:host_deck/server/features/port_forwards/secure_browser_tunnel_controller.dart';
import 'package:host_deck/server/features/ports/port_controller.dart';
import 'package:host_deck/server/features/processes/process_controller.dart';
import 'package:host_deck/server/features/systemd/systemd_controller.dart';
import 'package:host_deck/server/features/runtime/runtime_controller.dart';
import 'package:host_deck/server/features/servers/server_controller.dart';
import 'package:host_deck/server/features/server_metrics/server_metrics_controller.dart';
import 'package:host_deck/server/features/settings/settings_controller.dart';
import 'package:host_deck/server/features/system/system_controller.dart';
import 'package:host_deck/server/features/terminal/terminal_controller.dart';
import 'package:host_deck/server/routes/auth_routes.dart';
import 'package:host_deck/server/routes/code_server_routes.dart';
import 'package:host_deck/server/routes/access_routes.dart';
import 'package:host_deck/server/routes/agent_routes.dart';
import 'package:host_deck/server/routes/ai_agent_routes.dart';
import 'package:host_deck/server/routes/docker_routes.dart';
import 'package:host_deck/server/routes/cron_task_routes.dart';
import 'package:host_deck/server/routes/file_routes.dart';
import 'package:host_deck/server/routes/firewall_routes.dart';
import 'package:host_deck/server/routes/log_routes.dart';
import 'package:host_deck/server/routes/operation_log_routes.dart';
import 'package:host_deck/server/routes/port_forward_routes.dart';
import 'package:host_deck/server/routes/secure_browser_tunnel_routes.dart';
import 'package:host_deck/server/routes/port_routes.dart';
import 'package:host_deck/server/routes/process_routes.dart';
import 'package:host_deck/server/routes/systemd_routes.dart';
import 'package:host_deck/server/routes/runtime_routes.dart';
import 'package:host_deck/server/routes/server_routes.dart';
import 'package:host_deck/server/routes/server_metrics_routes.dart';
import 'package:host_deck/server/routes/settings_routes.dart';
import 'package:host_deck/server/routes/system_routes.dart';
import 'package:host_deck/server/routes/terminal_routes.dart';

class ApiRoutes {
  final AccessController accessController;
  final AuthController authController;
  final AgentController agentController;
  final AiAgentController aiAgentController;
  final SystemController systemController;
  final FileController fileController;
  final FirewallController firewallController;
  final OperationLogController operationLogController;
  final ServerLogController serverLogController;
  final TerminalController terminalController;
  final ServerController serverController;
  final DockerController dockerController;
  final CronTaskController cronTaskController;
  final PortController portController;
  final ProcessController processController;
  final SystemdController systemdController;
  final RuntimeController runtimeController;
  final ServerMetricsController serverMetricsController;
  final SettingsController settingsController;
  final PortForwardController portForwardController;
  final SecureBrowserTunnelController secureBrowserTunnelController;
  final CodeServerController codeServerController;

  ApiRoutes({
    required this.accessController,
    required this.authController,
    required this.agentController,
    required this.aiAgentController,
    required this.systemController,
    required this.fileController,
    required this.firewallController,
    required this.operationLogController,
    required this.serverLogController,
    required this.terminalController,
    required this.serverController,
    required this.dockerController,
    required this.cronTaskController,
    required this.portController,
    required this.processController,
    required this.systemdController,
    required this.runtimeController,
    required this.serverMetricsController,
    required this.settingsController,
    required this.portForwardController,
    required this.secureBrowserTunnelController,
    required this.codeServerController,
  });

  Router get router {
    final router = Router();
    registerAccessRoutes(router, accessController);
    registerAuthRoutes(router, authController);
    registerAgentRoutes(router, agentController);
    registerAiAgentRoutes(router, aiAgentController);
    registerServerRoutes(router, serverController);
    registerRuntimeRoutes(router, runtimeController);
    registerServerMetricsRoutes(router, serverMetricsController);
    registerSettingsRoutes(router, settingsController);
    registerPortForwardRoutes(router, portForwardController);
    registerSecureBrowserTunnelRoutes(router, secureBrowserTunnelController);
    registerCodeServerRoutes(router, codeServerController);
    registerSystemRoutes(router, systemController);
    registerPortRoutes(router, portController);
    registerFirewallRoutes(router, firewallController);
    registerProcessRoutes(router, processController);
    registerSystemdRoutes(router, systemdController);
    registerFileRoutes(router, fileController);
    registerOperationLogRoutes(router, operationLogController);
    registerLogRoutes(router, serverLogController);
    registerTerminalRoutes(router, terminalController);
    registerDockerRoutes(router, dockerController);
    registerCronTaskRoutes(router, cronTaskController);
    return router;
  }
}
