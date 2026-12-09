import { Router } from "express";
import fs from "fs";
import crypto from "crypto";
import {
  authenticate,
  createSession,
  deleteSession,
  generateSalt,
  hashPassword,
  invalidateUserSessions,
  PBKDF2_ITERATIONS,
  requireAdmin,
  verifyPassword,
  type AuthenticatedRequest
} from "../authMiddleware";
import { recordAuditEvent } from "../auditTrailService";
import { resolveWritableDataFile } from "../utils/storagePath";

interface DBUser {
  id: string;
  username: string;
  fullName: string;
  passwordHash: string;
  salt: string;
  pbkdf2Iterations?: number;
  role: "admin" | "auditor";
  createdAt: string;
  securityQuestion?: string;
  securityAnswerHash?: string;
  securityAnswerSalt?: string;
  recoveryKeyHash?: string;
}

const USERS_FILE = resolveWritableDataFile("users.json");

function loadUsers(): DBUser[] {
  if (!fs.existsSync(USERS_FILE)) {
    return [];
  }
  try {
    const data = fs.readFileSync(USERS_FILE, "utf8");
    const parsed = JSON.parse(data);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveUsers(users: DBUser[]): void {
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), "utf8");
}

const router = Router();

router.get("/api/auth/setup-needed", (_req, res) => {
  const users = loadUsers();
  res.json({ setupNeeded: users.length === 0 });
});

router.post("/api/auth/setup", (req, res) => {
  const { username, password, fullName, securityQuestion, securityAnswer, recoveryKey } = req.body || {};
  if (!username || !password || !fullName) {
    return res.status(400).json({ error: "Faltan campos obligatorios (usuario, contraseña, nombre completo)" });
  }
  if (typeof password !== "string" || password.length < 6) {
    return res.status(400).json({ error: "La contraseña debe tener al menos 6 caracteres" });
  }

  const users = loadUsers();
  if (users.length > 0) {
    return res.status(400).json({ error: "El sistema ya cuenta con usuarios creados. Setup no requerido." });
  }

  const salt = generateSalt();
  const passwordHash = hashPassword(password, salt);

  let securityAnswerHash: string | undefined;
  let securityAnswerSalt: string | undefined;
  if (securityQuestion && securityAnswer) {
    securityAnswerSalt = generateSalt();
    securityAnswerHash = hashPassword(String(securityAnswer).trim().toLowerCase(), securityAnswerSalt);
  }

  let recoveryKeyHash: string | undefined;
  if (recoveryKey) {
    recoveryKeyHash = hashPassword(String(recoveryKey).trim(), salt);
  }

  const adminUser: DBUser = {
    id: crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 15),
    username: String(username).trim().toLowerCase(),
    fullName: String(fullName).trim(),
    passwordHash,
    salt,
    pbkdf2Iterations: PBKDF2_ITERATIONS,
    role: "admin",
    createdAt: new Date().toISOString(),
    securityQuestion: securityQuestion ? String(securityQuestion).trim() : undefined,
    securityAnswerHash,
    securityAnswerSalt,
    recoveryKeyHash
  };

  users.push(adminUser);
  saveUsers(users);

  const token = createSession({
    userId: adminUser.id,
    username: adminUser.username,
    fullName: adminUser.fullName,
    role: adminUser.role
  });

  recordAuditEvent({
    username: adminUser.username,
    role: adminUser.role,
    category: "auth",
    action: "Cuenta Administrador inicial creada (Setup)",
    severity: "info"
  });

  res.json({
    success: true,
    token,
    user: {
      username: adminUser.username,
      fullName: adminUser.fullName,
      role: adminUser.role
    }
  });
});

router.post("/api/auth/login", (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: "Usuario y contraseña son requeridos" });
  }

  const users = loadUsers();
  const normalizedUsername = String(username).trim().toLowerCase();
  const userIndex = users.findIndex((u) => u.username === normalizedUsername);

  if (userIndex === -1) {
    return res.status(401).json({ error: "Credenciales incorrectas" });
  }

  const user = users[userIndex];
  const check = verifyPassword(String(password), user.salt, user.passwordHash, user.pbkdf2Iterations);
  if (!check.valid) {
    recordAuditEvent({
      username: normalizedUsername,
      role: "unknown",
      category: "auth",
      action: "Intento de inicio de sesión fallido",
      severity: "warning"
    });
    return res.status(401).json({ error: "Credenciales incorrectas" });
  }

  if (check.needsRehash) {
    const upgradedSalt = generateSalt();
    users[userIndex] = {
      ...user,
      salt: upgradedSalt,
      passwordHash: hashPassword(String(password), upgradedSalt, PBKDF2_ITERATIONS),
      pbkdf2Iterations: PBKDF2_ITERATIONS
    };
    saveUsers(users);
  }

  const token = createSession({
    userId: user.id,
    username: user.username,
    fullName: user.fullName,
    role: user.role
  });

  recordAuditEvent({
    username: user.username,
    role: user.role,
    category: "auth",
    action: "Inicio de sesión exitoso",
    severity: "info"
  });

  res.json({
    success: true,
    token,
    user: {
      username: user.username,
      fullName: user.fullName,
      role: user.role
    }
  });
});

router.get("/api/auth/recovery-question", (req, res) => {
  const username = req.query.username;
  if (!username || typeof username !== "string") {
    return res.status(400).json({ error: "Nombre de usuario requerido" });
  }

  const users = loadUsers();
  const user = users.find((u) => u.username === username.trim().toLowerCase());

  if (!user) {
    return res.status(404).json({ error: "Usuario no registrado" });
  }

  if (!user.securityQuestion) {
    return res.json({
      hasQuestion: false,
      message: "Este usuario no tiene configurada una pregunta de seguridad. Puede usar su clave de recuperación maestra si la tiene."
    });
  }

  res.json({
    hasQuestion: true,
    securityQuestion: user.securityQuestion
  });
});

router.post("/api/auth/recover-password", (req, res) => {
  const { username, securityAnswer, recoveryKey, newPassword } = req.body || {};

  if (!username || !newPassword) {
    return res.status(400).json({ error: "Nombre de usuario y nueva contraseña son requeridos" });
  }

  if (typeof newPassword !== "string" || newPassword.length < 6) {
    return res.status(400).json({ error: "La nueva contraseña debe tener al menos 6 caracteres" });
  }

  const users = loadUsers();
  const userIndex = users.findIndex((u) => u.username === String(username).trim().toLowerCase());

  if (userIndex === -1) {
    return res.status(404).json({ error: "Usuario no encontrado" });
  }

  const user = users[userIndex];
  let verified = false;

  if (securityAnswer && user.securityAnswerHash && user.securityAnswerSalt) {
    if (
      verifyPassword(
        String(securityAnswer).trim().toLowerCase(),
        user.securityAnswerSalt,
        user.securityAnswerHash,
        user.pbkdf2Iterations
      ).valid
    ) {
      verified = true;
    }
  }

  if (!verified && recoveryKey && user.recoveryKeyHash) {
    if (verifyPassword(String(recoveryKey).trim(), user.salt, user.recoveryKeyHash, user.pbkdf2Iterations).valid) {
      verified = true;
    }
  }

  if (!verified) {
    return res.status(401).json({ error: "La respuesta de seguridad o clave de recuperación es incorrecta" });
  }

  const newSalt = generateSalt();
  const newPasswordHash = hashPassword(newPassword, newSalt, PBKDF2_ITERATIONS);

  users[userIndex] = {
    ...user,
    passwordHash: newPasswordHash,
    salt: newSalt,
    pbkdf2Iterations: PBKDF2_ITERATIONS
  };

  saveUsers(users);
  invalidateUserSessions(user.id);

  recordAuditEvent({
    username: user.username,
    role: user.role,
    category: "auth",
    action: "Contraseña restablecida mediante recuperación",
    severity: "warning"
  });

  res.json({ success: true, message: "Contraseña restablecida con éxito" });
});

router.get("/api/auth/status", authenticate, (req: AuthenticatedRequest, res) => {
  res.json({
    loggedIn: true,
    user: req.user
  });
});

router.post("/api/auth/logout", authenticate, (req: AuthenticatedRequest, res) => {
  if (req.token) {
    deleteSession(req.token);
  }
  recordAuditEvent({
    username: req.user?.username,
    role: req.user?.role,
    category: "auth",
    action: "Cierre de sesión",
    severity: "info"
  });
  res.json({ success: true });
});

router.get("/api/auth/users", authenticate, requireAdmin, (_req: AuthenticatedRequest, res) => {
  const users = loadUsers();
  const safeUsers = users.map((u) => ({
    id: u.id,
    username: u.username,
    fullName: u.fullName,
    role: u.role,
    createdAt: u.createdAt,
    hasSecurityQuestion: !!u.securityQuestion,
    hasRecoveryKey: !!u.recoveryKeyHash
  }));

  res.json(safeUsers);
});

router.post("/api/auth/users", authenticate, requireAdmin, (req: AuthenticatedRequest, res) => {
  const { username, password, fullName, role, securityQuestion, securityAnswer, recoveryKey } = req.body || {};
  if (!username || !password || !fullName || !role) {
    return res.status(400).json({ error: "Todos los campos son obligatorios" });
  }
  if (typeof password !== "string" || password.length < 6) {
    return res.status(400).json({ error: "La contraseña debe tener al menos 6 caracteres" });
  }

  const users = loadUsers();
  const normalizedUsername = String(username).trim().toLowerCase();
  if (users.some((u) => u.username === normalizedUsername)) {
    return res.status(400).json({ error: "El nombre de usuario ya está registrado" });
  }

  const salt = generateSalt();
  const passwordHash = hashPassword(password, salt);

  let securityAnswerHash: string | undefined;
  let securityAnswerSalt: string | undefined;
  if (securityQuestion && securityAnswer) {
    securityAnswerSalt = generateSalt();
    securityAnswerHash = hashPassword(String(securityAnswer).trim().toLowerCase(), securityAnswerSalt);
  }

  let recoveryKeyHash: string | undefined;
  if (recoveryKey) {
    recoveryKeyHash = hashPassword(String(recoveryKey).trim(), salt);
  }

  const newUser: DBUser = {
    id: crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 15),
    username: normalizedUsername,
    fullName: String(fullName).trim(),
    passwordHash,
    salt,
    pbkdf2Iterations: PBKDF2_ITERATIONS,
    role: role === "admin" ? "admin" : "auditor",
    createdAt: new Date().toISOString(),
    securityQuestion: securityQuestion ? String(securityQuestion).trim() : undefined,
    securityAnswerHash,
    securityAnswerSalt,
    recoveryKeyHash
  };

  users.push(newUser);
  saveUsers(users);

  recordAuditEvent({
    username: req.user?.username,
    role: req.user?.role,
    category: "auth",
    action: `Nuevo usuario creado: ${newUser.username} (${newUser.role})`,
    target: newUser.username,
    severity: "info"
  });

  res.json({
    success: true,
    user: {
      id: newUser.id,
      username: newUser.username,
      fullName: newUser.fullName,
      role: newUser.role,
      createdAt: newUser.createdAt
    }
  });
});

router.delete("/api/auth/users/:id", authenticate, requireAdmin, (req: AuthenticatedRequest, res) => {
  const { id } = req.params;
  if (req.user?.userId === id) {
    return res.status(400).json({ error: "No puede eliminar su propia cuenta activa" });
  }

  let users = loadUsers();
  const targetUser = users.find((u) => u.id === id);
  const initialLen = users.length;
  users = users.filter((u) => u.id !== id);

  if (users.length === initialLen) {
    return res.status(404).json({ error: "Usuario no encontrado" });
  }

  saveUsers(users);
  invalidateUserSessions(id);

  recordAuditEvent({
    username: req.user?.username,
    role: req.user?.role,
    category: "auth",
    action: "Cuenta de usuario eliminada",
    target: targetUser?.username || id,
    severity: "warning"
  });

  res.json({ success: true, message: "Usuario eliminado correctamente" });
});

router.post("/api/auth/change-password", authenticate, (req: AuthenticatedRequest, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: "Contraseña actual y nueva contraseña son obligatorias" });
  }

  if (typeof newPassword !== "string" || newPassword.length < 6) {
    return res.status(400).json({ error: "La nueva contraseña debe tener al menos 6 caracteres" });
  }

  const users = loadUsers();
  const userIndex = users.findIndex((u) => u.id === req.user?.userId);

  if (userIndex === -1) {
    return res.status(404).json({ error: "Usuario no encontrado" });
  }

  const user = users[userIndex];
  const check = verifyPassword(String(currentPassword), user.salt, user.passwordHash, user.pbkdf2Iterations);

  if (!check.valid) {
    return res.status(401).json({ error: "La contraseña actual es incorrecta" });
  }

  const newSalt = generateSalt();
  user.salt = newSalt;
  user.pbkdf2Iterations = PBKDF2_ITERATIONS;
  user.passwordHash = hashPassword(newPassword, newSalt, PBKDF2_ITERATIONS);

  users[userIndex] = user;
  saveUsers(users);
  recordAuditEvent({
    username: req.user?.username,
    role: req.user?.role,
    category: "auth",
    action: "Cambio de contraseña personal",
    severity: "info"
  });

  res.json({ success: true, message: "Contraseña actualizada exitosamente" });
});

router.get("/api/auth/recovery-info", authenticate, (req: AuthenticatedRequest, res) => {
  const users = loadUsers();
  const user = users.find((u) => u.id === req.user?.userId);

  if (!user) {
    return res.status(404).json({ error: "Usuario no encontrado" });
  }

  res.json({
    hasQuestion: !!user.securityQuestion,
    securityQuestion: user.securityQuestion || null,
    hasRecoveryKey: !!user.recoveryKeyHash
  });
});

router.post("/api/auth/update-recovery", authenticate, (req: AuthenticatedRequest, res) => {
  const { securityQuestion, securityAnswer, recoveryKey } = req.body || {};

  if (!securityQuestion || !securityAnswer) {
    return res.status(400).json({ error: "La pregunta y la respuesta de seguridad son obligatorias" });
  }

  const users = loadUsers();
  const userIndex = users.findIndex((u) => u.id === req.user?.userId);

  if (userIndex === -1) {
    return res.status(404).json({ error: "Usuario no encontrado" });
  }

  const user = users[userIndex];
  const answerSalt = generateSalt();
  const answerHash = hashPassword(String(securityAnswer).trim().toLowerCase(), answerSalt);

  user.securityQuestion = String(securityQuestion).trim();
  user.securityAnswerHash = answerHash;
  user.securityAnswerSalt = answerSalt;

  if (recoveryKey) {
    user.recoveryKeyHash = hashPassword(String(recoveryKey).trim(), user.salt);
  }

  users[userIndex] = user;
  saveUsers(users);

  res.json({
    success: true,
    message: "Método de recuperación actualizado correctamente"
  });
});

router.post("/api/auth/admin/change-password", authenticate, requireAdmin, (req: AuthenticatedRequest, res) => {
  const { userId, newPassword } = req.body || {};
  if (!userId || !newPassword) {
    return res.status(400).json({ error: "ID de usuario y nueva contraseña son obligatorios" });
  }

  if (typeof newPassword !== "string" || newPassword.length < 6) {
    return res.status(400).json({ error: "La nueva contraseña debe tener al menos 6 caracteres" });
  }

  const users = loadUsers();
  const userIndex = users.findIndex((u) => u.id === userId);

  if (userIndex === -1) {
    return res.status(404).json({ error: "Usuario no encontrado" });
  }

  const user = users[userIndex];
  const newSalt = generateSalt();
  user.salt = newSalt;
  user.pbkdf2Iterations = PBKDF2_ITERATIONS;
  user.passwordHash = hashPassword(newPassword, newSalt, PBKDF2_ITERATIONS);

  users[userIndex] = user;
  saveUsers(users);
  invalidateUserSessions(user.id);

  recordAuditEvent({
    username: req.user?.username,
    role: req.user?.role,
    category: "auth",
    action: "Contraseña restablecida por administrador",
    target: user.username,
    severity: "warning"
  });

  res.json({
    success: true,
    message: `Contraseña para el usuario "${user.username}" actualizada por el administrador.`
  });
});

export default router;
