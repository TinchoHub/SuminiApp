import { describe, it, expect } from 'vitest';
import { assertSafeTestDatabaseUrl, extractSupabaseRef } from './helpers/testDb.js';

describe('Guard anti-producción para tests de base de datos', () => {
  it('extrae el project ref tanto de SUPABASE_URL como de Postgres directo y pooler', () => {
    expect(extractSupabaseRef('https://abcdefghijklmnop.supabase.co')).toBe('abcdefghijklmnop');
    expect(
      extractSupabaseRef('postgresql://postgres:secret@db.abcdefghijklmnop.supabase.co:5432/postgres')
    ).toBe('abcdefghijklmnop');
    expect(
      extractSupabaseRef(
        'postgresql://postgres.abcdefghijklmnop:secret@aws-0-sa-east-1.pooler.supabase.com:5432/postgres'
      )
    ).toBe('abcdefghijklmnop');
  });

  it('se niega a correr si TEST_DATABASE_URL coincide con el proyecto de producción (directo o pooler)', () => {
    const prodUrl = 'https://prodref1234567890.supabase.co';

    expect(() =>
      assertSafeTestDatabaseUrl({
        testDatabaseUrl:
          'postgresql://postgres.prodref1234567890:pass@aws-0-sa-east-1.pooler.supabase.com:5432/postgres',
        allowDestructive: 'true',
        prodSupabaseUrl: prodUrl,
        envFilePath: '__nonexistent__'
      })
    ).toThrow(/producción/i);

    expect(() =>
      assertSafeTestDatabaseUrl({
        testDatabaseUrl:
          'postgresql://postgres:pass@db.prodref1234567890.supabase.co:5432/postgres',
        allowDestructive: 'true',
        prodSupabaseUrl: prodUrl,
        envFilePath: '__nonexistent__'
      })
    ).toThrow(/producción/i);
  });

  it('se niega a correr si falta ALLOW_DESTRUCTIVE_DB_TESTS=true', () => {
    expect(() =>
      assertSafeTestDatabaseUrl({
        testDatabaseUrl:
          'postgresql://postgres.testref1234567890:pass@aws-0-sa-east-1.pooler.supabase.com:5432/postgres',
        allowDestructive: 'false',
        prodSupabaseUrl: 'https://prodref1234567890.supabase.co',
        envFilePath: '__nonexistent__'
      })
    ).toThrow(/ALLOW_DESTRUCTIVE_DB_TESTS/i);
  });

  it('permite correr únicamente contra un proyecto distinto y confirmado', () => {
    expect(
      assertSafeTestDatabaseUrl({
        testDatabaseUrl:
          'postgresql://postgres.testref1234567890:pass@aws-0-sa-east-1.pooler.supabase.com:5432/postgres',
        allowDestructive: 'true',
        prodSupabaseUrl: 'https://prodref1234567890.supabase.co',
        envFilePath: '__nonexistent__'
      })
    ).toBe(true);
  });
});
