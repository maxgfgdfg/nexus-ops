import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Incident, OpsSnapshot, Service } from '../../../packages/shared/src/types.ts';
import { createServer } from '../src/server.ts';
import { OpsStore } from '../src/store.ts';

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

async function closeServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

describe('nexus-ops API', () => {
  let server: http.Server;
  let baseUrl: string;
  let probeTarget: http.Server;
  let probeTargetUrl: string;

  before(async () => {
    probeTarget = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    probeTargetUrl = await listen(probeTarget);

    server = createServer({
      enableBackgroundTick: false,
      heartbeatIntervalMs: 60_000,
    });
    baseUrl = await listen(server);
  });

  after(async () => {
    await closeServer(server);
    await closeServer(probeTarget);
  });

  it('returns service health metadata on GET /health', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    const data = (await res.json()) as { status: string; service: string; services: number };
    assert.equal(data.status, 'ok');
    assert.equal(data.service, 'nexus-ops-api');
    assert.ok(data.services >= 6);
  });

  it('returns full snapshot with metrics, services, and incidents', async () => {
    const res = await fetch(`${baseUrl}/api/snapshot`);
    assert.equal(res.status, 200);
    const snapshot = (await res.json()) as OpsSnapshot;
    assert.equal(snapshot.mode, 'live');
    assert.equal(snapshot.services.length, 6);
    assert.ok(snapshot.incidents.length >= 3);
    assert.equal(snapshot.metrics.totalServices, 6);
    assert.ok(snapshot.metrics.overallUptimePct > 90);
    assert.ok(snapshot.metrics.avgLatencyMs > 0);
  });

  it('handles OPTIONS preflight requests', async () => {
    const res = await fetch(`${baseUrl}/api/services`, { method: 'OPTIONS' });
    assert.equal(res.status, 204);
    assert.ok(res.headers.get('access-control-allow-methods')?.includes('PATCH'));
  });

  it('validates and runs full CRUD + real HTTP probe on services', async () => {
    const invalidRes = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'x', endpoint: 'bad' }),
    });
    assert.equal(invalidRes.status, 400);

    const badProbeRes = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bad Protocol',
        endpoint: 'ftp://example.com',
        probeUrl: 'ftp://example.com',
      }),
    });
    assert.equal(badProbeRes.status, 400);

    const createRes = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Cache Relay',
        region: 'eu-central-1',
        endpoint: probeTargetUrl,
        probeUrl: probeTargetUrl,
        description: 'Local test HTTP probe target.',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as Service;
    assert.equal(created.name, 'Cache Relay');
    assert.equal(created.probeUrl, probeTargetUrl);

    const dupRes = await fetch(`${baseUrl}/api/services`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Cache Relay',
        endpoint: probeTargetUrl,
      }),
    });
    assert.equal(dupRes.status, 409);

    const checkRes = await fetch(`${baseUrl}/api/services/${created.id}/check`, { method: 'POST' });
    assert.equal(checkRes.status, 200);
    const checkData = (await checkRes.json()) as {
      service: Service;
      probe: { status: string; statusCode: number; latencyMs: number };
    };
    assert.equal(checkData.probe.status, 'operational');
    assert.equal(checkData.probe.statusCode, 200);
    assert.ok(checkData.probe.latencyMs >= 1);
    assert.equal(checkData.service.samples.length, 2);

    const filterRes = await fetch(`${baseUrl}/api/services?status=degraded`);
    assert.equal(filterRes.status, 200);
    const filtered = (await filterRes.json()) as { services: Service[] };
    assert.ok(filtered.services.every((s) => s.status === 'degraded'));

    const deleteRes = await fetch(`${baseUrl}/api/services/${created.id}`, { method: 'DELETE' });
    assert.equal(deleteRes.status, 200);
    const missingDeleteRes = await fetch(`${baseUrl}/api/services/${created.id}`, { method: 'DELETE' });
    assert.equal(missingDeleteRes.status, 404);
  });

  it('rejects malformed JSON bodies cleanly', async () => {
    const res = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-json',
    });
    assert.equal(res.status, 400);
  });

  it('runs incident create, acknowledge, and resolve lifecycle', async () => {
    const missingSvcRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serviceId: 'does-not-exist',
        title: 'Unknown service failure',
        severity: 'sev1',
      }),
    });
    assert.equal(missingSvcRes.status, 404);

    const createRes = await fetch(`${baseUrl}/api/incidents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serviceId: 'svc-auth',
        title: 'Token signing latency spike',
        summary: 'Observing elevated JWKS rotation latency in eu-central-1.',
        severity: 'sev2',
        owner: 'auth-oncall',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as Incident;
    assert.equal(created.status, 'open');
    assert.equal(created.acknowledgedAt, undefined);
    assert.equal(created.resolvedAt, undefined);

    const badPatch = await fetch(`${baseUrl}/api/incidents/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'bogus' }),
    });
    assert.equal(badPatch.status, 400);

    const ackRes = await fetch(`${baseUrl}/api/incidents/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'acknowledged' }),
    });
    assert.equal(ackRes.status, 200);
    const acked = (await ackRes.json()) as Incident;
    assert.equal(acked.status, 'acknowledged');
    assert.ok(acked.acknowledgedAt);
    assert.equal(acked.resolvedAt, undefined);

    const resolveRes = await fetch(`${baseUrl}/api/incidents/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'resolved',
        summary: 'Rotated signing keys cleanly; latency returned to baseline.',
      }),
    });
    assert.equal(resolveRes.status, 200);
    const resolved = (await resolveRes.json()) as Incident;
    assert.equal(resolved.status, 'resolved');
    assert.equal(resolved.acknowledgedAt, acked.acknowledgedAt);
    assert.ok(resolved.resolvedAt);

    const listRes = await fetch(`${baseUrl}/api/incidents?status=resolved`);
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { incidents: Incident[] };
    assert.ok(listData.incidents.some((inc) => inc.id === created.id));
  });

  it('streams initial snapshot and subsequent updates over SSE', async () => {
    const controller = new AbortController();
    const res = await fetch(`${baseUrl}/api/stream`, {
      signal: controller.signal,
      headers: { Accept: 'text/event-stream' },
    });

    assert.equal(res.status, 200);
    assert.ok(res.headers.get('content-type')?.includes('text/event-stream'));
    assert.ok(res.headers.get('cache-control')?.includes('no-cache'));

    const reader = res.body?.getReader();
    assert.ok(reader);
    const decoder = new TextDecoder();

    let buffer = '';
    const readUntil = async (marker: string): Promise<string> => {
      while (!buffer.includes(marker)) {
        const chunk = await reader.read();
        assert.equal(chunk.done, false);
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      return buffer;
    };

    await readUntil('\n\n');
    assert.ok(buffer.includes('event: snapshot'));
    const snapshotMatch = buffer.match(/event: snapshot\ndata: (.+)\n\n/);
    assert.ok(snapshotMatch);
    const initialSnapshot = JSON.parse(snapshotMatch[1]) as OpsSnapshot;
    assert.equal(initialSnapshot.services.length, 6);

    const checkRes = await fetch(`${baseUrl}/api/services/svc-cdn/check`, { method: 'POST' });
    assert.equal(checkRes.status, 200);

    await readUntil('event: update');
    assert.ok(buffer.includes('"reason":"service.checked"'));

    controller.abort();
    await reader.cancel().catch(() => undefined);
  });

  it('persists and reloads store state via DATA_FILE', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexus-ops-store-'));
    const file = join(dir, 'ops-store.json');
    try {
      const storeA = new OpsStore(file);
      const added = storeA.addService({
        name: 'Audit Logger',
        region: 'eu-west-1',
        endpoint: 'https://audit.internal.nexus/health',
      });
      const storeB = new OpsStore(file);
      const loaded = storeB.getService(added.id);
      assert.ok(loaded);
      assert.equal(loaded.name, 'Audit Logger');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
