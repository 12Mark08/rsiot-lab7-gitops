import express from 'express';

// === Параметры варианта 33 (ЛР7) ===
const STU_ID = process.env.STU_ID ?? '230271';
const STU_VARIANT = process.env.STU_VARIANT ?? '33';
// RELEASE меняется в коммите полного пути: v1 -> v2, сервис в кластере показывает новую версию без kubectl.
// (комментарий добавлен после первого запуска CI: готовность ждали циклом, а не одним запросом)
// (сборка в CI стала мультиархитектурной после ErrImagePull на ARM-ноде kind)
const RELEASE = 'v1';
const APP_VERSION = process.env.APP_VERSION ?? '0.1.0';
const alertThresholdC = process.env.ALERT_THRESHOLD_C ?? 'unset';

const port = Number(process.env.PORT ?? 8113);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be a valid TCP port');
}

const app = express();
const APP_POD_NAME = process.env.HOSTNAME ?? 'local';
// Стейтлесс: реестр устройств и датчиков живёт только в памяти этого пода.
const devices = new Map();
const counters = { requests: 0, sensorsAccepted: 0 };
const identifier = /^[a-zA-Z0-9_-]{1,64}$/;
const startedAt = Date.now();

function log(event, details = {}) {
  console.log(JSON.stringify({ time: new Date().toISOString(), event, ...details }));
}

app.use(express.json({ limit: '16kb' }));
app.use((req, res, next) => {
  counters.requests += 1;
  res.on('finish', () => log('request', { method: req.method, path: req.path, status: res.statusCode }));
  next();
});

// Пробы: liveness отвечает за сам процесс, readiness — ещё и за прогрев (2 с).
app.get('/health/live', (_req, res) => {
  res.json({ status: 'alive', pod: APP_POD_NAME });
});

app.get('/health/ready', (_req, res) => {
  if (Date.now() - startedAt >= 2000) {
    res.json({ status: 'ready', pod: APP_POD_NAME });
  } else {
    res.status(503).json({ status: 'warming up', pod: APP_POD_NAME });
  }
});

// Корень: отсюда видно, какой релиз и какой под ответил (нужно для экспериментов ЛР7).
app.get('/', (_req, res) => {
  res.json({
    service: 'devices',
    release: RELEASE,
    version: APP_VERSION,
    variant: STU_VARIANT,
    pod: APP_POD_NAME,
    alert_threshold_c: alertThresholdC,
  });
});

// Регистрация/чтение датчика устройства (наследие ЛР5, стейтлесс-вариант).
app.post('/devices/:id/sensors', (req, res) => {
  const deviceId = req.params.id;
  const { id, type, unit } = req.body ?? {};
  if (!identifier.test(deviceId) || typeof id !== 'string' || !identifier.test(id) ||
      typeof type !== 'string' || !type.trim() || type.length > 64 ||
      (unit !== undefined && (typeof unit !== 'string' || unit.length > 32))) {
    return res.status(400).json({ error: 'Expected device ID and sensor {id, type, unit?}' });
  }
  const sensors = devices.get(deviceId) ?? new Map();
  const created = !sensors.has(id);
  sensors.set(id, { id, type: type.trim(), ...(unit === undefined ? {} : { unit }) });
  devices.set(deviceId, sensors);
  counters.sensorsAccepted += 1;
  return res.status(created ? 201 : 200).json({ deviceId, sensor: sensors.get(id) });
});

app.get('/devices/:id/sensors', (req, res) => {
  const deviceId = req.params.id;
  if (!identifier.test(deviceId)) return res.status(400).json({ error: 'Invalid device ID' });
  const sensors = [...(devices.get(deviceId)?.values() ?? [])].sort((a, b) => a.id.localeCompare(b.id));
  return res.json({ deviceId, sensors });
});

app.get('/metrics', (_req, res) => {
  res.type('text/plain').send(
    `devices_requests_total ${counters.requests}\ndevices_sensors_accepted_total ${counters.sensorsAccepted}\n`,
  );
});

app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError || error.type === 'entity.too.large') {
    return res.status(400).json({ error: 'Invalid or oversized JSON' });
  }
  log('error', { message: error.message });
  return res.status(500).json({ error: 'Internal error' });
});

const server = app.listen(port, '0.0.0.0', () => {
  log('started', {
    port,
    release: RELEASE,
    version: APP_VERSION,
    STU_ID,
    STU_VARIANT,
    alert_threshold_c: alertThresholdC,
  });
});

// Graceful shutdown по SIGTERM: дать соединениям закрыться штатно.
let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  log('shutdown_requested', { signal });
  server.close(() => {
    log('graceful_shutdown_complete');
    process.exitCode = 0;
  });
  setTimeout(() => {
    log('shutdown_timeout');
    server.closeAllConnections();
  }, 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
