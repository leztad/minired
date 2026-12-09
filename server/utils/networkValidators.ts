export function isValidIpv4(ip: string): boolean {
  if (!ip || typeof ip !== "string") return false;
  const trimmed = ip.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    return Number.isInteger(n) && n >= 0 && n <= 255;
  });
}

export function isValidHostnameOrIp(target: string): boolean {
  if (!target || typeof target !== "string") return false;
  const trimmed = target.trim();
  if (trimmed.length === 0 || trimmed.length > 100) return false;
  if (isValidIpv4(trimmed)) return true;
  // Strict hostname pattern (no spaces, shell metacharacters, or leading dash)
  return /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/.test(trimmed);
}

export function isValidMacAddress(mac: string): boolean {
  if (!mac || typeof mac !== "string") return false;
  const clean = mac.replace(/[:-]/g, "").trim();
  return /^[0-9a-fA-F]{12}$/.test(clean);
}

export function extractSubnetBase(subnet: string): string | null {
  if (!subnet || typeof subnet !== "string") return null;
  const trimmed = subnet.trim();
  const match = trimmed.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\.(\d{1,3}))?(?:\/(\d{1,2}))?$/);
  if (!match) return null;

  const octets = [match[1], match[2], match[3], ...(match[4] ? [match[4]] : [])];
  if (!octets.every((o) => Number(o) >= 0 && Number(o) <= 255)) {
    return null;
  }
  if (match[5] !== undefined) {
    const cidr = Number(match[5]);
    if (!Number.isInteger(cidr) || cidr < 0 || cidr > 32) return null;
  }

  return `${match[1]}.${match[2]}.${match[3]}`;
}

export function isBlockedLoopbackOrMetadata(target: string): boolean {
  const normalized = target.trim().toLowerCase();
  if (
    normalized === "localhost" ||
    normalized === "::1" ||
    normalized === "0.0.0.0" ||
    normalized.startsWith("127.") ||
    normalized === "169.254.169.254" ||
    normalized.startsWith("169.254.") ||
    normalized === "100.100.100.200" ||
    normalized === "metadata.google.internal" ||
    normalized.endsWith(".internal")
  ) {
    return true;
  }
  return false;
}
