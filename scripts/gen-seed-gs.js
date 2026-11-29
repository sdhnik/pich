// Вписує рецепти-приклади з src/core/seed.js у apps-script/Code.gs (блок SEED).
import { readFileSync, writeFileSync } from 'node:fs';
import { seedRows } from '../src/core/seed.js';

const path = new URL('../apps-script/Code.gs', import.meta.url);
const { recipes, ingredients, steps } = seedRows();
const block = `const SEED = ${JSON.stringify({ recipes, ingredients, steps }, null, 1)};\n`;
const src = readFileSync(path, 'utf8');
const out = src.replace(/(\/\/ SEED:BEGIN[^\n]*\n)[\s\S]*?(\/\/ SEED:END)/, `$1${block}$2`);
writeFileSync(path, out);
console.log(`SEED: ${recipes.length} рецепти, ${ingredients.length} продуктів, ${steps.length} кроків`);
