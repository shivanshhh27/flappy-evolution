import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { catalogSeedSql } from '../src/seed.js';

const target = fileURLToPath(new URL('../../../supabase/migrations/20261210000003_seed_catalog.sql', import.meta.url));
writeFileSync(target, catalogSeedSql());
console.log('wrote', target);
