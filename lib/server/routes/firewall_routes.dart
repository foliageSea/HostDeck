import 'package:shelf_router/shelf_router.dart';

import 'package:host_deck/server/features/firewall/firewall_controller.dart';

void registerFirewallRoutes(Router router, FirewallController controller) {
  router.get('/api/firewall/status', controller.status);
  router.post('/api/firewall/toggle', controller.toggle);
  router.post('/api/firewall/rules', controller.addRule);
  router.post('/api/firewall/rules/delete', controller.deleteRule);
  router.delete('/api/firewall/session', controller.closeSession);
}
