import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { BaileysSession } from '../../baileys/session.js';
import type { LidResolver } from '../../baileys/jid-resolver.js';

const { mockExistsSync, mockReaddirSync, mockRmSync } = vi.hoisted(() => ({
  mockExistsSync: vi.fn(() => false),
  mockReaddirSync: vi.fn(() => []),
  mockRmSync: vi.fn(),
}));

vi.mock('node:fs', () => ({
  existsSync: mockExistsSync,
  readdirSync: mockReaddirSync,
  rmSync: mockRmSync,
}));

const mockLidMapping = {
  getPNForLID: vi.fn(async () => null),
  storeLIDPNMappings: vi.fn(),
  getLIDForPN: vi.fn(async () => null),
  getLIDsForPNs: vi.fn(async () => null),
};

class MockSocket {
  user = { id: '51999000000@s.whatsapp.net', name: 'Test Simulator' };
  end = vi.fn(async () => {});
  logout = vi.fn(async () => {});
  sendMessage = vi.fn(async (jid: string, content: any) => ({ key: { remoteJid: jid, id: 'mock_msg_id', fromMe: true }, message: content, status: 1 }));
  sendPresenceUpdate = vi.fn(async () => {});
  readMessages = vi.fn(async () => {});
  signalRepository = { lidMapping: mockLidMapping };
  ev = new EventEmitter();
}

// Mock the Baileys module — we don't want real WhatsApp connections in tests
vi.mock('@whiskeysockets/baileys', () => {
  return {
    default: vi.fn(() => {
      const sock = new MockSocket();
      setTimeout(() => {
        sock.ev.emit('connection.update', { connection: 'open' });
      }, 10);
      return sock;
    }),
    useMultiFileAuthState: vi.fn(async () => ({
      state: { creds: {}, keys: {} },
      saveCreds: vi.fn(async () => {}),
    })),
    DisconnectReason: {
      loggedOut: 401,
      badSession: 500,
      connectionClosed: 428,
      connectionLost: 408,
      connectionReplaced: 440,
      timedOut: 408,
      unavailableService: 503,
      forbidden: 403,
      multideviceMismatch: 411,
      restartRequired: 515,
    },
    Browsers: { ubuntu: (name: string) => [name, 'Ubuntu', '22.04'] },
    fetchLatestBaileysVersion: vi.fn(async () => ({ version: [2, 3000, 1035194821], isLatest: true })),
    makeWASocket: vi.fn(() => {
      const sock = new MockSocket();
      setTimeout(() => {
        sock.ev.emit('connection.update', { connection: 'open' });
      }, 10);
      return sock;
    }),
  };
});

describe('BaileysSession', () => {
  let session: BaileysSession;

  beforeEach(() => {
    mockExistsSync.mockReset().mockReturnValue(false);
    mockReaddirSync.mockReset().mockReturnValue([]);
    mockRmSync.mockReset();
    mockLidMapping.getPNForLID.mockReset().mockResolvedValue(null);
    mockLidMapping.getLIDForPN.mockReset().mockResolvedValue(null);
    mockLidMapping.getLIDsForPNs.mockReset().mockResolvedValue(null);
    mockLidMapping.storeLIDPNMappings.mockReset();
    session = new BaileysSession({
      authDir: './test_auth',
      onInboundMessage: vi.fn(),
      onStatusUpdate: vi.fn(),
    });
  });

  it('starts disconnected before connect() is called', () => {
    expect(session.isConnected()).toBe(false);
    expect(session.currentQR()).toBeUndefined();
    expect(session.phoneNumber()).toBeUndefined();
  });

  it('exposes the session status provider interface', () => {
    const provider = session.asStatusProvider();
    expect(provider.isConnected).toBeTypeOf('function');
    expect(provider.phoneNumber).toBeTypeOf('function');
  });

  it('exposes the message gateway interface', () => {
    const gateway = session.asGateway();
    expect(gateway.send).toBeTypeOf('function');
    expect(gateway.markRead).toBeTypeOf('function');
    expect(gateway.sendTyping).toBeTypeOf('function');
  });

  it('connect() resolves without throwing', async () => {
    await expect(session.connect()).resolves.not.toThrow();
  });

  it('becomes connected after successful connection', async () => {
    await session.connect();
    // Wait for the simulated connection.update event
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(session.isConnected()).toBe(true);
  });

  it('stores QR code when connection.update provides one', async () => {
    await session.connect();
    // Manually trigger a QR event
    session['emitConnectionUpdate']({ qr: 'mock_qr_string' });
    expect(session.currentQR()).toBe('mock_qr_string');
  });

  it('clears QR code when connection becomes open', async () => {
    await session.connect();
    session['emitConnectionUpdate']({ qr: 'mock_qr_string' });
    expect(session.currentQR()).toBe('mock_qr_string');

    session['emitConnectionUpdate']({ connection: 'open' });
    expect(session.currentQR()).toBeUndefined();
  });

  it('passes lidMapping as second argument to onInboundMessage', async () => {
    const onInbound = vi.fn();
    const sessionWithSpy = new BaileysSession({
      authDir: './test_auth',
      onInboundMessage: onInbound,
      onStatusUpdate: vi.fn(),
    });

    await sessionWithSpy.connect();
    await new Promise(resolve => setTimeout(resolve, 50));

    // Simulate an inbound message via the socket's messages.upsert event
    const sock = sessionWithSpy.socket()!;
    (sock as any).ev.emit('messages.upsert', {
      messages: [
        { key: { remoteJid: '51999000001@s.whatsapp.net', fromMe: false, id: 'test1' }, message: {} },
      ],
      type: 'notify',
    });

    expect(onInbound).toHaveBeenCalledOnce();
    expect(onInbound).toHaveBeenCalledWith(
      expect.objectContaining({ key: expect.objectContaining({ id: 'test1' }) }),
      expect.objectContaining({ getPNForLID: expect.any(Function) }),
    );
  });

  it('passes null as lidResolver when socket has no signalRepository', async () => {
    const onInbound = vi.fn();
    const sessionWithSpy = new BaileysSession({
      authDir: './test_auth',
      onInboundMessage: onInbound,
      onStatusUpdate: vi.fn(),
    });

    await sessionWithSpy.connect();
    await new Promise(resolve => setTimeout(resolve, 50));

    // Remove signalRepository to simulate missing property
    const sock = sessionWithSpy.socket()!;
    delete (sock as any).signalRepository;

    (sock as any).ev.emit('messages.upsert', {
      messages: [
        { key: { remoteJid: '51999000001@s.whatsapp.net', fromMe: false, id: 'test2' }, message: {} },
      ],
      type: 'notify',
    });

    expect(onInbound).toHaveBeenCalledOnce();
    expect(onInbound).toHaveBeenCalledWith(
      expect.objectContaining({ key: expect.objectContaining({ id: 'test2' }) }),
      null,
    );
  });

  it('uses the LID mapping for outbound messages and returns the sent key', async () => {
    await session.connect();
    await new Promise(resolve => setTimeout(resolve, 50));

    mockLidMapping.getLIDForPN.mockResolvedValueOnce('48915483205670@lid');

    const key = await session.asGateway().send('51903429745', { text: 'hola' });

    const sock = session.socket() as any;
    expect(mockLidMapping.getLIDForPN).toHaveBeenCalledWith('51903429745@s.whatsapp.net');
    expect(sock.sendMessage).toHaveBeenCalledWith('48915483205670@lid', { text: 'hola' }, undefined);
    expect(key).toEqual({ remoteJid: '48915483205670@lid', id: 'mock_msg_id', fromMe: true });
  });

  it('rejects sends with "Session not connected" while disconnected', async () => {
    await expect(session.asGateway().send('51903429745', { text: 'hola' })).rejects.toThrow('Session not connected');
  });

  it('quotes the cached original message when replying with context', async () => {
    await session.connect();
    await new Promise(resolve => setTimeout(resolve, 50));
    const sock = session.socket() as any;
    const inbound = {
      key: { remoteJid: '51999000001@s.whatsapp.net', fromMe: false, id: 'IN-1' },
      message: { conversation: 'hola' },
    };
    sock.ev.emit('messages.upsert', { messages: [inbound], type: 'notify' });

    await session.asGateway().send('51999000001', { text: 'respuesta' }, {
      quoted: { remoteJid: '51999000001@s.whatsapp.net', id: 'IN-1', fromMe: false },
    });
    expect(sock.sendMessage.mock.calls[0][2]).toEqual({ quoted: inbound });

    await session.asGateway().send('51999000001', { text: 'otra' }, {
      quoted: { remoteJid: '51999000001@s.whatsapp.net', id: 'UNKNOWN', fromMe: false },
    });
    expect(sock.sendMessage.mock.calls[1][2].quoted.key.id).toBe('UNKNOWN');
  });

  it('marks messages as read and shows the typing indicator, pausing it after 25 s', async () => {
    await session.connect();
    await new Promise(resolve => setTimeout(resolve, 50));
    const sock = session.socket() as any;
    const key = { remoteJid: '51999000001@s.whatsapp.net', id: 'IN-1', fromMe: false };

    await session.asGateway().markRead(key);
    expect(sock.readMessages).toHaveBeenCalledWith([key]);

    vi.useFakeTimers();
    try {
      await session.asGateway().sendTyping(key);
      expect(sock.sendPresenceUpdate).toHaveBeenCalledWith('composing', '51999000001@s.whatsapp.net');
      vi.advanceTimersByTime(25_000);
      expect(sock.sendPresenceUpdate).toHaveBeenCalledWith('paused', '51999000001@s.whatsapp.net');
    } finally {
      vi.useRealTimers();
    }
  });

  it('forwards message updates to onStatusUpdate', async () => {
    const onStatusUpdate = vi.fn();
    const sessionWithSpy = new BaileysSession({
      authDir: './test_auth',
      onInboundMessage: vi.fn(),
      onStatusUpdate,
    });

    await sessionWithSpy.connect();
    await new Promise(resolve => setTimeout(resolve, 50));

    const updates = [
      { key: { remoteJid: '51999000001@s.whatsapp.net', fromMe: true, id: 'msg-1' }, update: { status: 2 } },
    ];
    (sessionWithSpy.socket() as any).ev.emit('messages.update', updates);

    expect(onStatusUpdate).toHaveBeenCalledWith({ type: 'messages.update', updates });
  });

  it('forwards message receipt updates to onStatusUpdate', async () => {
    const onStatusUpdate = vi.fn();
    const sessionWithSpy = new BaileysSession({
      authDir: './test_auth',
      onInboundMessage: vi.fn(),
      onStatusUpdate,
    });

    await sessionWithSpy.connect();
    await new Promise(resolve => setTimeout(resolve, 50));

    const receipts = [
      { key: { remoteJid: '51999000001@s.whatsapp.net', fromMe: true, id: 'msg-2' }, receipt: { userJid: '51903429745@s.whatsapp.net' } },
    ];
    (sessionWithSpy.socket() as any).ev.emit('message-receipt.update', receipts);

    expect(onStatusUpdate).toHaveBeenCalledWith({ type: 'message-receipt.update', receipts });
  });

  // ── hasCredentials ──

  describe('hasCredentials()', () => {
    it('returns true when creds.json exists', () => {
      mockExistsSync.mockReturnValue(true);
      expect(session.hasCredentials()).toBe(true);
      expect(mockExistsSync).toHaveBeenCalledWith('./test_auth/creds.json');
    });

    it('returns false when creds.json does not exist', () => {
      mockExistsSync.mockReturnValue(false);
      expect(session.hasCredentials()).toBe(false);
    });
  });

  // ── handleConnectionUpdate — disconnect categories ──

  describe('handleConnectionUpdate — disconnect categories', () => {
    function makeBoomError(statusCode: number) {
      return { output: { statusCode } };
    }

    function emitClose(statusCode: number) {
      session.emitConnectionUpdate({
        connection: 'close',
        lastDisconnect: { error: makeBoomError(statusCode) },
      } as any);
    }

    it('QR timeout (408 + isPairing): qr_expired, clears QR', async () => {
      mockExistsSync.mockReturnValue(false);
      await session.connect();
      // isPairing=true because no credentials; emit QR then close
      session.emitConnectionUpdate({ qr: 'test_qr' } as any);
      emitClose(408);

      expect(session.getDashboardStatus()).toBe('qr_expired');
      expect(session.getStatusMessage()).toBe('El código QR expiró');
      expect(session.currentQR()).toBeUndefined();
    });

    it('transient (408 without isPairing): sets connecting', async () => {
      mockExistsSync.mockReturnValue(true);
      await session.connect();
      await new Promise(resolve => setTimeout(resolve, 50));

      emitClose(408);

      expect(session.getDashboardStatus()).toBe('connecting');
    });

    it('terminal (401): deletes auth, sets idle', async () => {
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockReturnValue(['creds.json', 'session-1']);
      await session.connect();
      await new Promise(resolve => setTimeout(resolve, 50));

      emitClose(401);

      expect(mockRmSync).toHaveBeenCalledWith(expect.stringMatching(/[\\/]creds\.json$/), { recursive: true, force: true });
      expect(mockRmSync).toHaveBeenCalledWith(expect.stringMatching(/[\\/]session-1$/), { recursive: true, force: true });
      expect(session.getDashboardStatus()).toBe('idle');
      expect(session.getStatusMessage()).toBe('Sesión cerrada por WhatsApp');
    });

    it('terminal (401): does not throw when auth cleanup fails', async () => {
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockReturnValue(['creds.json']);
      mockRmSync.mockImplementation(() => {
        throw new Error('EBUSY');
      });
      await session.connect();
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(() => emitClose(401)).not.toThrow();
      expect(session.getDashboardStatus()).toBe('idle');
      expect(session.getStatusMessage()).toBe('Sesión cerrada por WhatsApp');
    });

    it('terminal (500): deletes auth, sets idle', async () => {
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockReturnValue(['creds.json']);
      await session.connect();
      await new Promise(resolve => setTimeout(resolve, 50));

      emitClose(500);

      expect(mockRmSync).toHaveBeenCalledWith(expect.stringMatching(/[\\/]creds\.json$/), { recursive: true, force: true });
      expect(session.getDashboardStatus()).toBe('idle');
      expect(session.getStatusMessage()).toBe('Sesión cerrada por WhatsApp');
    });

    it('disconnect(true): clears auth even when socket is idle', async () => {
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockReturnValue(['creds.json']);

      await session.disconnect(true);

      expect(mockRmSync).toHaveBeenCalledWith(expect.stringMatching(/[\\/]creds\.json$/), { recursive: true, force: true });
      expect(session.getDashboardStatus()).toBe('idle');
    });

    it('conflict (440): sets replaced', async () => {
      mockExistsSync.mockReturnValue(true);
      await session.connect();
      await new Promise(resolve => setTimeout(resolve, 50));

      emitClose(440);

      expect(session.getDashboardStatus()).toBe('replaced');
      expect(session.getStatusMessage()).toBe('WhatsApp está abierto en otro dispositivo');
    });

    it('transient (428): sets connecting', async () => {
      mockExistsSync.mockReturnValue(true);
      await session.connect();
      await new Promise(resolve => setTimeout(resolve, 50));

      emitClose(428);

      expect(session.getDashboardStatus()).toBe('connecting');
    });

    it('transient (503): sets connecting', async () => {
      mockExistsSync.mockReturnValue(true);
      await session.connect();
      await new Promise(resolve => setTimeout(resolve, 50));

      emitClose(503);

      expect(session.getDashboardStatus()).toBe('connecting');
    });
  });
});
