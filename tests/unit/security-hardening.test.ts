import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import * as path from 'path';
import { AuthService } from '../../src/services/auth-service.js';
import { DocumentService, sanitizeFileExtension } from '../../src/services/document-service.js';
import { AIService, validateOutboundAiUrl } from '../../src/services/ai-service.js';
import { VaultService } from '../../src/services/vault-service.js';

describe('Security hardening', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), 'roadmap-skill-sec-'));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
    delete process.env.ANUBIS_GATEWAY_KEY;
    delete process.env.ANUBIS_GATEWAY_INTERNAL_URL;
    delete process.env.ALLOW_LOCAL_AI_URLS;
  });

  describe('AuthService', () => {
    it('supports concurrent registrations without losing users and uses UUID ids', async () => {
      const auth = new AuthService(tempDir);
      const [a, b] = await Promise.all([
        auth.register('alice', 'password123'),
        auth.register('bob', 'password456'),
      ]);

      expect(a.user.id).toMatch(/^usr_[0-9a-f-]{36}$/);
      expect(b.user.id).toMatch(/^usr_[0-9a-f-]{36}$/);
      expect(auth.verifyToken(a.token)?.username).toBe('alice');
      expect(auth.verifyToken(b.token)?.username).toBe('bob');
    });

    it('returns identical generic error for unknown user and wrong password', async () => {
      const auth = new AuthService(tempDir);
      await auth.register('charlie', 'secret123');

      await expect(auth.login('nobody', 'secret123')).rejects.toThrow('用户名或密码错误');
      await expect(auth.login('charlie', 'wrongpass')).rejects.toThrow('用户名或密码错误');
    });

    it('fails closed when users.json is corrupt instead of wiping users', async () => {
      const auth = new AuthService(tempDir);
      await writeFile(path.join(tempDir, 'users.json'), '{not valid json', 'utf-8');
      await expect(auth.register('dave', 'password123')).rejects.toThrow();
    });

    it('throws in production when JWT_SECRET is unset', async () => {
      const prevEnv = process.env.NODE_ENV;
      const prevSecret = process.env.JWT_SECRET;
      process.env.NODE_ENV = 'production';
      delete process.env.JWT_SECRET;
      try {
        const auth = new AuthService(tempDir);
        await expect(auth.register('eve', 'password123')).rejects.toThrow(/JWT_SECRET/);
      } finally {
        process.env.NODE_ENV = prevEnv;
        if (prevSecret !== undefined) process.env.JWT_SECRET = prevSecret;
      }
    });
  });

  describe('DocumentService upload hardening', () => {
    it('rejects path traversal and disallowed extensions', () => {
      expect(sanitizeFileExtension('pdf')).toBe('pdf');
      expect(sanitizeFileExtension('.MD')).toBe('md');
      expect(() => sanitizeFileExtension('pdf/../../evil')).toThrow();
      expect(() => sanitizeFileExtension('../sh')).toThrow();
      expect(() => sanitizeFileExtension('exe')).toThrow();
      expect(() => sanitizeFileExtension('bat')).toThrow();
    });

    it('rejects out-of-range chunk indexes and isolates chunk dirs by userId', async () => {
      const docs = new DocumentService(tempDir);
      await expect(docs.saveChunk('up1', -1, 2, Buffer.from('x'), 'usr_1')).rejects.toThrow();
      await expect(docs.saveChunk('up1', 2, 2, Buffer.from('x'), 'usr_1')).rejects.toThrow();
      await expect(docs.saveChunk('up1', 0, 999, Buffer.from('x'), 'usr_1')).rejects.toThrow();

      await docs.saveChunk('shared-id', 0, 1, Buffer.from('hello from user 1'), 'usr_1');
      await expect(
        docs.mergeChunks('usr_2', {
          uploadId: 'shared-id',
          totalChunks: 1,
          originalName: 'note.txt',
          fileType: 'txt',
        })
      ).rejects.toThrow();
    });
  });

  describe('AIService secrets & SSRF validation', () => {
    it('does not fall back to a hardcoded ANUBIS_GATEWAY_KEY', () => {
      delete process.env.ANUBIS_GATEWAY_KEY;
      const ai = new AIService();
      expect(ai.getServerKeyStatus().anubis).toBe(false);
    });

    it('blocks metadata, private IPs, remote HTTP, and unapproved loopback', () => {
      expect(() => validateOutboundAiUrl('http://169.254.169.254/latest/meta-data')).toThrow();
      expect(() => validateOutboundAiUrl('https://metadata.google.internal/computeMetadata/v1')).toThrow();
      expect(() => validateOutboundAiUrl('https://10.0.0.5/v1')).toThrow();
      expect(() => validateOutboundAiUrl('https://192.168.1.10/v1')).toThrow();
      expect(() => validateOutboundAiUrl('http://127.0.0.1:8080/v1')).toThrow();
      expect(() => validateOutboundAiUrl('http://example.com/v1')).toThrow();

      expect(validateOutboundAiUrl('https://api.openai.com/v1')).toBe('https://api.openai.com/v1');
      expect(
        validateOutboundAiUrl('http://localhost:11434/v1', { allowLoopback: true })
      ).toBe('http://localhost:11434/v1');
    });

    it('routes anubis-gateway to server-configured ANUBIS_GATEWAY_INTERNAL_URL without opening arbitrary loopback SSRF', async () => {
      process.env.ANUBIS_GATEWAY_INTERNAL_URL = 'http://127.0.0.1:8000/v1';
      process.env.ANUBIS_GATEWAY_KEY = 'sk-internal-test';
      const ai = new AIService();

      const creds = ai.resolveCredentials({
        provider: 'anubis-gateway',
        baseUrl: 'https://api.anubisroot.top/v1',
      });
      expect(creds.baseUrl).toBe('http://127.0.0.1:8000/v1');
      expect(creds.apiKey).toBe('sk-internal-test');

      // Arbitrary loopback port remains blocked for custom providers
      await expect(
        ai.fetchModels({
          provider: 'custom',
          baseUrl: 'http://127.0.0.1:6379/v1',
          apiKey: 'sk-test',
        })
      ).rejects.toThrow(/禁止访问/);
    });
  });

  describe('VaultService YAML escaping', () => {
    it('escapes backslashes, quotes, and newlines in YAML values', () => {
      const vault = new VaultService();
      const escaped = vault.escapeYamlString('a"b\\c\nd');
      expect(escaped).toBe('a\\"b\\\\c\\nd');
    });
  });
});
