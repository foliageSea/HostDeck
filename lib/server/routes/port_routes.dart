import 'package:shelf_router/shelf_router.dart';

import 'package:host_deck/server/features/ports/port_controller.dart';

void registerPortRoutes(Router router, PortController controller) {
  router.get('/api/ports', controller.list);
  router.delete('/api/ports/session', controller.closeSession);
}
