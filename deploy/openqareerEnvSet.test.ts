import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, 'openqareer-env-set');

function run(input: string, file: string): string {
  return execFileSync('bash', [SCRIPT], {
    input,
    env: {
      ...process.env,
      OPENQAREER_ENV_FILE: file,
      OPENQAREER_ENV_OWNER: `${process.getuid?.()}:${process.getgid?.()}`,
    },
    encoding: 'utf8',
  });
}

describe('openqareer-env-set: ключ Anthropic (28.10)', () => {
  it('ставит ключ, не печатает значение и повтором ничего не меняет', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'oq-env-')), 'openqareer.env');
    writeFileSync(file, 'OPENQAREER_AI_MODEL=gpt-5.6-luna\n');
    const key = 'sk-ant-api03-Abc_def-123';
    const first = run(`OPENQAREER_ANTHROPIC_API_KEY=${key}\n`, file);
    expect(first).toContain('OPENQAREER_ANTHROPIC_API_KEY set');
    expect(first).not.toContain(key);
    expect(readFileSync(file, 'utf8')).toContain(`OPENQAREER_ANTHROPIC_API_KEY=${key}`);
    expect(run(`OPENQAREER_ANTHROPIC_API_KEY=${key}\n`, file)).toContain('unchanged');
  });
});

describe('openqareer-env-set: ключ Search Console (04.11)', () => {
  it('принимает base64 со знаками + / = и не печатает значение', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'oq-env-')), 'openqareer.env');
    writeFileSync(file, 'OPENQAREER_AI_MODEL=gpt-5.6-luna\n');
    const value = `${'QUJD+/'.repeat(30)}==`;
    const first = run(`OPENQAREER_GSC_SERVICE_ACCOUNT_B64=${value}\n`, file);
    expect(first).toContain('OPENQAREER_GSC_SERVICE_ACCOUNT_B64 set');
    expect(first).not.toContain(value);
    expect(readFileSync(file, 'utf8')).toContain(`OPENQAREER_GSC_SERVICE_ACCOUNT_B64=${value}`);
  });
});

describe('openqareer-env-set: ворота кредита Vertex (04.11)', () => {
  it.each([
    ['OPENQAREER_VERTEX_CREDIT_USD', '250'],
    ['OPENQAREER_VERTEX_CREDIT_SINCE', '2026-11-04'],
    ['OPENQAREER_VERTEX_CREDIT_SINCE', '2026-11-04T12:30:00Z'],
    ['OPENQAREER_VERTEX_CREDIT_UNTIL', '2026-11-09'],
    ['OPENQAREER_VERTEX_DAY_USD', '80'],
    ['OPENQAREER_VERTEX_CATALOG_SUMMARY_DAY_USD', '5.5'],
  ])('ставит %s=%s', (key, value) => {
    const file = join(mkdtempSync(join(tmpdir(), 'oq-env-')), 'openqareer.env');
    writeFileSync(file, 'OPENQAREER_AI_MODEL=gpt-5.6-luna\n');
    expect(run(`${key}=${value}\n`, file)).toContain(`${key} set`);
    expect(readFileSync(file, 'utf8')).toContain(`${key}=${value}`);
  });

  it('прежний ключ дневного предела Gemini больше не разрешён', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'oq-env-')), 'openqareer.env');
    writeFileSync(file, 'OPENQAREER_AI_MODEL=gpt-5.6-luna\n');
    expect(() => run('OPENQAREER_BULK_GEMINI_DAY_USD=1\n', file)).toThrow();
  });
});

describe('openqareer-env-set: флаг нового кабинета B640 (B649)', () => {
  const KEY = 'OPENQAREER_CABINET_B640_USERNAMES';
  const envFile = (): string => {
    const file = join(mkdtempSync(join(tmpdir(), 'oq-env-')), 'openqareer.env');
    writeFileSync(file, 'OPENQAREER_AI_MODEL=gpt-5.6-luna\n');
    return file;
  };

  it.each([['first.test'], ['first.test,second_test,Third-3'], ['*']])(
    'ставит значение %s и не печатает его',
    (value) => {
      const file = envFile();
      const output = run(`${KEY}=${value}\n`, file);
      expect(output).toContain(`${KEY} set`);
      expect(output).not.toContain(`=${value}`);
      expect(readFileSync(file, 'utf8')).toContain(`${KEY}=${value}\n`);
      expect(run(`${KEY}=${value}\n`, file)).toContain('unchanged');
    },
  );

  it.each([
    ['пробел после запятой', 'first.test, second.test'],
    ['точка с запятой', 'first.test;second.test'],
    ['пустое значение', ''],
    ['звёздочка рядом с именем', 'first.test,*'],
    ['маска', '*.test'],
    ['слишком короткое имя', 'ab'],
    ['запятая в конце', 'first.test,'],
    ['подстановка оболочки', '$(id)'],
  ])('отклоняет значение: %s', (_name, value) => {
    const file = envFile();
    expect(() => run(`${KEY}=${value}\n`, file)).toThrow(/unexpected shape/u);
    expect(readFileSync(file, 'utf8')).not.toContain(KEY);
  });

  it('заменяет прежний список, а не дописывает второй строкой', () => {
    const file = envFile();
    run(`${KEY}=first.test\n`, file);
    run(`${KEY}=*\n`, file);
    const lines = readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line.startsWith(`${KEY}=`));
    expect(lines).toEqual([`${KEY}=*`]);
  });
});

describe('openqareer-env-set: ключ YouTube Data API (B668, 19.11)', () => {
  it('ставит ключ, не печатает значение и повтором ничего не меняет', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'oq-env-')), 'openqareer.env');
    writeFileSync(file, 'OPENQAREER_AI_MODEL=gpt-5.6-luna\n');
    const key = 'AIzaSyTest_key-0123456789abcdefghijklm';
    const first = run(`OPENQAREER_YOUTUBE_API_KEY=${key}\n`, file);
    expect(first).toContain('OPENQAREER_YOUTUBE_API_KEY set');
    expect(first).not.toContain(key);
    expect(readFileSync(file, 'utf8')).toContain(`OPENQAREER_YOUTUBE_API_KEY=${key}`);
    expect(run(`OPENQAREER_YOUTUBE_API_KEY=${key}\n`, file)).toContain('unchanged');
  });
});

describe('openqareer-env-set: B752', () => {
  it('включает и выключает разбиение кластеров', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'env-set-')), 'openqareer.env');
    writeFileSync(file, '');
    expect(run('CLUSTER_SPLIT_ENABLED=true\n', file)).toContain('CLUSTER_SPLIT_ENABLED set');
    run('CLUSTER_SPLIT_ENABLED=false\n', file);
    expect(readFileSync(file, 'utf8')).toBe('CLUSTER_SPLIT_ENABLED=false\n');
  });
});

describe('openqareer-env-set: агент разбора ссылок (B817)', () => {
  const setup = () => {
    const file = join(mkdtempSync(join(tmpdir(), 'env-set-')), 'openqareer.env');
    writeFileSync(file, '');
    return file;
  };

  it.each([
    ['OPENQAREER_LINK_REVIEW_AGENT_ON', '1'],
    ['OPENQAREER_LINK_REVIEW_AGENT_ON', '0'],
    ['OPENQAREER_LINK_REVIEW_DAILY_CALLS', '1'],
    ['OPENQAREER_LINK_REVIEW_DAILY_CALLS', '200'],
    ['OPENQAREER_LINK_REVIEW_DAILY_CALLS', '1000'],
    ['OPENQAREER_LINK_REVIEW_DAILY_USD', '0.5'],
    ['OPENQAREER_LINK_REVIEW_DAILY_USD', '5'],
    ['OPENQAREER_LINK_REVIEW_DAILY_USD', '99.99'],
    ['OPENQAREER_LINK_REVIEW_DAILY_USD', '100'],
  ])('принимает %s=%s', (key, value) => {
    const file = setup();
    expect(run(`${key}=${value}\n`, file)).toContain(`${key} set`);
    expect(readFileSync(file, 'utf8')).toBe(`${key}=${value}\n`);
  });

  it.each([
    ['OPENQAREER_LINK_REVIEW_AGENT_ON', 'true'],
    ['OPENQAREER_LINK_REVIEW_AGENT_ON', '2'],
    ['OPENQAREER_LINK_REVIEW_AGENT_ON', '11'],
    ['OPENQAREER_LINK_REVIEW_DAILY_CALLS', '0'],
    ['OPENQAREER_LINK_REVIEW_DAILY_CALLS', '1001'],
    ['OPENQAREER_LINK_REVIEW_DAILY_CALLS', '10.5'],
    ['OPENQAREER_LINK_REVIEW_DAILY_CALLS', '-5'],
    ['OPENQAREER_LINK_REVIEW_DAILY_USD', '0'],
    ['OPENQAREER_LINK_REVIEW_DAILY_USD', '0.0'],
    ['OPENQAREER_LINK_REVIEW_DAILY_USD', '100.5'],
    ['OPENQAREER_LINK_REVIEW_DAILY_USD', '101'],
    ['OPENQAREER_LINK_REVIEW_DAILY_USD', '-1'],
    ['OPENQAREER_LINK_REVIEW_DAILY_USD', '1,5'],
    ['OPENQAREER_LINK_REVIEW_DAILY_USD', 'abc'],
  ])('отклоняет %s=%s и не пишет в файл', (key, value) => {
    const file = setup();
    expect(() => run(`${key}=${value}\n`, file)).toThrow();
    expect(readFileSync(file, 'utf8')).toBe('');
  });
});
