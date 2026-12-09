import express from "express";
import path from "path";
import dotenv from "dotenv";
import os from "os";
import { createServer as createViteServer } from "vite";
import { startSyslogServer, startTrapServer } from "./server/syslogTrapService";
import authRoutes from "./server/routes/authRoutes";
import preferencesRoutes from "./server/routes/preferencesRoutes";
import systemUpdatesRoutes from "./server/routes/systemUpdatesRoutes";
import networkToolsRoutes from "./server/routes/networkToolsRoutes";
import snmpRoutes from "./server/routes/snmpRoutes";
import notificationsSyslogRoutes from "./server/routes/notificationsSyslogRoutes";
import securityComplianceRoutes from "./server/routes/securityComplianceRoutes";
import auditTrailRoutes from "./server/routes/auditTrailRoutes";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

// Health check endpoint for container / load balancer probes
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Scoped CORS for Tauri desktop shell and local development
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const hostHeader = req.headers.host;
  const isAllowedOrigin =
    !!origin &&
    (origin.startsWith("tauri://") ||
      origin.startsWith("https://tauri.localhost") ||
      origin.startsWith("http://localhost:") ||
      origin.startsWith("http://127.0.0.1:") ||
      (hostHeader && (origin === `https://${hostHeader}` || origin === `http://${hostHeader}`)));

  if (isAllowedOrigin && origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With");

  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});

// Modular Express Routers
app.use(authRoutes);
app.use(preferencesRoutes);
app.use(systemUpdatesRoutes);
app.use(networkToolsRoutes);
app.use(snmpRoutes);
app.use(notificationsSyslogRoutes);
app.use(securityComplianceRoutes);
app.use(auditTrailRoutes);

async function start() {
  // Iniciar receptores UDP pasivos para Syslog y Traps SNMP
  startSyslogServer(10514).catch(() => {});
  startTrapServer(10162).catch(() => {});

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        host: "0.0.0.0",
        allowedHosts: true,
        hmr: process.env.ENABLE_HMR === "true"
      },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`\n======================================================`);
    console.log(`🚀 RedMonitor iniciado en el puerto ${PORT}`);
    console.log(`👉 Acceso Local:  http://localhost:${PORT}`);
    try {
      const nets = os.networkInterfaces();
      for (const name of Object.keys(nets)) {
        for (const netIf of nets[name] || []) {
          if (netIf.family === "IPv4" && !netIf.internal) {
            console.log(`🌐 Acceso en LAN (${name}): http://${netIf.address}:${PORT}`);
          }
        }
      }
    } catch {}
    console.log(`======================================================\n`);
  });

  server.on("error", (err: any) => {
    if (err.code === "EADDRINUSE") {
      console.error(`\n❌ ERROR: El puerto ${PORT} ya está siendo utilizado.`);
      console.error(`👉 Cierra la aplicación que usa el puerto ${PORT} o inicia con otro puerto (ej: PORT=3001 npm run dev)\n`);
    } else {
      console.error("❌ Error en el servidor:", err);
    }
  });
}

start().catch((err) => {
  console.error("Fatal error starting server:", err);
  process.exit(1);
});
