import 'package:shelf_router/shelf_router.dart';

import 'package:host_deck/server/features/systemd/systemd_controller.dart';

void registerSystemdRoutes(Router router, SystemdController controller) {
  router.get('/api/systemd/services', controller.list);
  router.post('/api/systemd/daemon-reload', controller.daemonReload);
  router.delete('/api/systemd/session', controller.closeSession);
  router.get('/api/systemd/services/<unit>', controller.detail);
  router.post('/api/systemd/services/<unit>/action', controller.action);
  router.get('/api/systemd/services/<unit>/unit-file', controller.readUnitFile);
  router.put('/api/systemd/services/<unit>/unit-file', controller.saveUnitFile);
  router.get('/api/systemd/services/<unit>/logs', controller.logs);
  router.get('/api/systemd/services/<unit>/logs/stream', controller.streamLogs);
}
