import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(__dirname, '../..');

/**
 * Extrae el project ref de una URL de Supabase (ej. https://<ref>.supabase.co)
 * o de una connection string de Postgres de Supabase (db.<ref>.supabase.co o postgres.<ref>@...).
 */
export function extractSupabaseRef(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;

  try {
    const parsed = new URL(rawUrl);

    // 1. https://<ref>.supabase.co o db.<ref>.supabase.co
    const hostMatch = /^(?:db\.)?([a-z0-9]{15,30})\.supabase\.co$/i.exec(parsed.hostname);
    if (hostMatch) return hostMatch[1].toLowerCase();

    // 2. Pooler de Supabase: usuario postgres.<ref>
    const userMatch = /^postgres\.([a-z0-9]{15,30})$/i.exec(decodeURIComponent(parsed.username || ''));
    if (userMatch) return userMatch[1].toLowerCase();
  } catch {
    // No es URL válida
  }

  return null;
}

/**
 * Lee el ref y host de producción desde backend/.env en memoria (sin exponer secretos)
 * para impedir que los tests destructivos corran contra producción.
 */
function readProdIndicatorsFromEnvFile(envFilePath = path.join(BACKEND_ROOT, '.env')) {
  if (!fs.existsSync(envFilePath)) {
    return { prodRef: null, prodHost: null };
  }
  const parsed = dotenv.parse(fs.readFileSync(envFilePath, 'utf8'));
  const prodUrl = parsed.SUPABASE_URL || '';
  let prodHost = null;
  try {
    prodHost = prodUrl ? new URL(prodUrl).hostname.toLowerCase() : null;
  } catch {
    prodHost = null;
  }
  return {
    prodRef: extractSupabaseRef(prodUrl),
    prodHost
  };
}

/**
 * Valida que TEST_DATABASE_URL sea segura para tests destructivos y NO apunte a producción.
 * Lanza Error explícito ante cualquier sospecha de producción o configuración incompleta.
 */
export function assertSafeTestDatabaseUrl({
  testDatabaseUrl,
  allowDestructive,
  prodSupabaseUrl,
  envFilePath
} = {}) {
  if (!testDatabaseUrl || !String(testDatabaseUrl).trim()) {
    throw new Error(
      'TEST_DATABASE_URL no está configurada. Creá backend/.env.test (ignorado por Git) apuntando al proyecto de prueba.'
    );
  }

  if (String(allowDestructive).toLowerCase() !== 'true') {
    throw new Error(
      'Bloqueo de seguridad: definí ALLOW_DESTRUCTIVE_DB_TESTS=true en backend/.env.test para confirmar que es una base de prueba.'
    );
  }

  let parsedTest;
  try {
    parsedTest = new URL(testDatabaseUrl);
  } catch {
    throw new Error('TEST_DATABASE_URL no tiene un formato de URL válido.');
  }

  if (!['postgres:', 'postgresql:'].includes(parsedTest.protocol)) {
    throw new Error('TEST_DATABASE_URL debe usar protocolo postgres:// o postgresql://.');
  }

  const testHost = parsedTest.hostname.toLowerCase();
  const testRef = extractSupabaseRef(testDatabaseUrl);

  // Recolectar indicadores de producción tanto del parámetro explícito como de backend/.env
  const fromFile = readProdIndicatorsFromEnvFile(envFilePath);
  const prodRefs = new Set([fromFile.prodRef, extractSupabaseRef(prodSupabaseUrl)].filter(Boolean));
  const prodHosts = new Set([fromFile.prodHost].filter(Boolean));
  if (prodSupabaseUrl) {
    try {
      prodHosts.add(new URL(prodSupabaseUrl).hostname.toLowerCase());
    } catch {
      // ignorar
    }
  }

  if (testRef && prodRefs.has(testRef)) {
    throw new Error(
      'ABORTADO: TEST_DATABASE_URL apunta al mismo proyecto Supabase de producción (project ref coincidente).'
    );
  }

  for (const ref of prodRefs) {
    if (testDatabaseUrl.toLowerCase().includes(ref)) {
      throw new Error(
        'ABORTADO: TEST_DATABASE_URL contiene el identificador del proyecto de producción.'
      );
    }
  }

  if (prodHosts.has(testHost)) {
    throw new Error('ABORTADO: TEST_DATABASE_URL apunta al mismo host que producción.');
  }

  return true;
}

export function loadTestDbEnv() {
  const testEnvPath = path.join(BACKEND_ROOT, '.env.test');
  if (fs.existsSync(testEnvPath)) {
    dotenv.config({ path: testEnvPath, override: false });
  }
  return {
    testDatabaseUrl: process.env.TEST_DATABASE_URL,
    allowDestructive: process.env.ALLOW_DESTRUCTIVE_DB_TESTS
  };
}

export function createTestDbPool() {
  const { testDatabaseUrl, allowDestructive } = loadTestDbEnv();
  assertSafeTestDatabaseUrl({
    testDatabaseUrl,
    allowDestructive,
    prodSupabaseUrl: process.env.SUPABASE_URL
  });

  const isLocal =
    testDatabaseUrl.includes('localhost') || testDatabaseUrl.includes('127.0.0.1');

  return new pg.Pool({
    connectionString: testDatabaseUrl,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 6
  });
}
