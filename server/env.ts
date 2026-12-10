// Loaded first so every module sees variables from an optional .env file.
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');
