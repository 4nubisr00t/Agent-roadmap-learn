import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { getStorageDir } from '../utils/path-helpers.js';
import { writeJsonFile, ensureDir } from '../utils/file-helpers.js';

export interface User {
  id: string;
  username: string;
  passwordHash: string;
  createdAt: string;
}

export interface UserPublic {
  id: string;
  username: string;
  createdAt: string;
}

const JWT_EXPIRES_IN = '7d';

function resolveJwtSecret(baseDir: string): string {
  const envSecret = process.env.JWT_SECRET?.trim();
  if (envSecret) {
    return envSecret;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable must be set in production.');
  }

  // Persist a CSPRNG secret locally for dev/single-user mode instead of a hardcoded literal
  const secretFile = path.join(baseDir, '.jwt-secret');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf-8').trim();
      if (existing.length >= 32) {
        return existing;
      }
    }
    const generated = crypto.randomBytes(48).toString('hex');
    fs.mkdirSync(baseDir, { recursive: true });
    fs.writeFileSync(secretFile, generated, { encoding: 'utf-8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(48).toString('hex');
  }
}

export class AuthService {
  private usersFile: string;
  private jwtSecret: string | null = null;
  private mutationQueue: Promise<void> = Promise.resolve();

  constructor(baseDir?: string) {
    const resolvedBase = baseDir ?? path.dirname(getStorageDir());
    this.usersFile = path.join(resolvedBase, 'users.json');
  }

  private getJwtSecret(): string {
    if (process.env.JWT_SECRET?.trim()) {
      return process.env.JWT_SECRET.trim();
    }
    if (!this.jwtSecret) {
      this.jwtSecret = resolveJwtSecret(path.dirname(this.usersFile));
    }
    return this.jwtSecret;
  }

  private async runSerialized<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.mutationQueue;
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.mutationQueue = current;

    try {
      await previous;
      return await operation();
    } finally {
      release();
    }
  }

  private loadUsers(): User[] {
    if (!fs.existsSync(this.usersFile)) {
      return [];
    }
    const raw = fs.readFileSync(this.usersFile, 'utf-8');
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error('Corrupt user store: expected an array of users');
    }
    return parsed as User[];
  }

  private async saveUsers(users: User[]): Promise<void> {
    await ensureDir(path.dirname(this.usersFile));
    await writeJsonFile(this.usersFile, users);
  }

  async register(username: string, password: string): Promise<{ user: UserPublic; token: string }> {
    const cleanUsername = (username ?? '').trim();
    if (!cleanUsername || cleanUsername.length < 2) {
      throw new Error('用户名长度至少为 2 个字符');
    }
    if (!password || password.length < 6) {
      throw new Error('密码长度至少为 6 个字符');
    }

    return this.runSerialized(async () => {
      const users = this.loadUsers();
      const existing = users.find((u) => u.username.toLowerCase() === cleanUsername.toLowerCase());
      if (existing) {
        throw new Error(`用户名 "${cleanUsername}" 已经存在，请直接登录或换一个用户名`);
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const now = new Date().toISOString();
      const newUser: User = {
        id: `usr_${crypto.randomUUID()}`,
        username: cleanUsername,
        passwordHash,
        createdAt: now,
      };

      users.push(newUser);
      await this.saveUsers(users);

      const token = this.generateToken(newUser);
      return {
        user: { id: newUser.id, username: newUser.username, createdAt: newUser.createdAt },
        token,
      };
    });
  }

  async login(username: string, password: string): Promise<{ user: UserPublic; token: string }> {
    const cleanUsername = (username ?? '').trim();
    const users = this.loadUsers();
    const user = users.find((u) => u.username.toLowerCase() === cleanUsername.toLowerCase());

    if (!user) {
      throw new Error('用户名或密码错误');
    }

    const isMatch = await bcrypt.compare(password ?? '', user.passwordHash);
    if (!isMatch) {
      throw new Error('用户名或密码错误');
    }

    const token = this.generateToken(user);
    return {
      user: { id: user.id, username: user.username, createdAt: user.createdAt },
      token,
    };
  }

  verifyToken(token: string): UserPublic | null {
    try {
      const decoded = jwt.verify(token, this.getJwtSecret()) as { id: string; username: string };
      const users = this.loadUsers();
      const user = users.find((u) => u.id === decoded.id);
      if (!user) return null;
      return { id: user.id, username: user.username, createdAt: user.createdAt };
    } catch {
      return null;
    }
  }

  private generateToken(user: User): string {
    return jwt.sign(
      { id: user.id, username: user.username },
      this.getJwtSecret(),
      { expiresIn: JWT_EXPIRES_IN }
    );
  }
}

export const authService = new AuthService();
