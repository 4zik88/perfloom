import { loadConfig } from '../config.js';
import { openDb } from './client.js';

const config = loadConfig();
const db = openDb(config.DATABASE_PATH);
db.$client.close();
console.log(`Migrations applied to ${config.DATABASE_PATH}`);
