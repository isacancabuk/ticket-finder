import { select } from '@inquirer/prompts';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function start() {
  const answer = await select({
    message: 'Hangi modu çalıştırmak istiyorsunuz?',
    choices: [
      {
        name: 'Tüm Sistem (API Sunucusu + Bütün Schedulerlar)',
        value: 'all',
        description: 'Tüm sistemi tek terminalde başlatır (Varsayılan)',
      },
      {
        name: 'UK Scheduler + API Sunucusu',
        value: 'uk_api',
        description: 'Sadece UK sorgularını çalıştırır ve arayüz için API sunucusunu başlatır.',
      },
      {
        name: 'Non-UK Scheduler (Ek Terminal)',
        value: 'non_uk',
        description: 'Sadece DE, ES, NL, vb. sorgularını çalıştırır. (API sunucusu başlatmaz)',
      },
      {
        name: 'MX Scheduler (Ek Terminal)',
        value: 'mx',
        description: 'Sadece MX sorgularını çalıştırır. (API sunucusu başlatmaz)',
      },
      {
        name: 'FR Scheduler (Ek Terminal)',
        value: 'fr',
        description: 'Sadece FR sorgularını çalıştırır. (API sunucusu başlatmaz, 10sn aralıkla)',
      },
      {
        name: 'FIFA Scheduler (Ek Terminal)',
        value: 'fifa',
        description: 'Sadece FIFA WC26 sorgularını çalıştırır. (API sunucusu başlatmaz, 30sn aralıkla)',
      },
      {
        name: 'Fansale Scheduler (Ek Terminal)',
        value: 'fansale',
        description: 'Sadece Fansale (IT) sorgularını çalıştırır. (API sunucusu başlatmaz, 30sn aralıkla)',
      },
      {
        name: 'FIFA Cookie Harvester (Puppeteer)',
        value: 'fifa_cookie',
        description: 'Arka planda Puppeteer çalıştırarak FIFA çerezlerini günceller. (API sunucusu başlatmaz)',
      },
      {
        name: 'FR Cookie Harvester (Puppeteer)',
        value: 'fr_cookie',
        description: 'Arka planda Puppeteer çalıştırarak Ticketmaster FR çerezlerini günceller. (API sunucusu başlatmaz)',
      },
      {
        name: 'Fansale Cookie Harvester (Puppeteer)',
        value: 'fansale_cookie',
        description: 'Arka planda Puppeteer çalıştırarak Fansale.it çerezlerini günceller. (API sunucusu başlatmaz)',
      },
      {
        name: 'FIFA Shop Scheduler (Ek Terminal)',
        value: 'fifa_shop',
        description: 'Sadece FIFA Shop sorgularını çalıştırır. (API sunucusu başlatmaz, 30sn aralıkla)',
      },
      {
        name: 'FIFA Shop Cookie Harvester (Puppeteer)',
        value: 'fifa_shop_cookie',
        description: 'Arka planda Puppeteer çalıştırarak FIFA Shop çerezlerini günceller. (API sunucusu başlatmaz)',
      },
      {
        name: 'Stade de France Scheduler (Ek Terminal)',
        value: 'stdefrance',
        description: 'Sadece Stade de France sorgularını çalıştırır. (API sunucusu başlatmaz, 15sn aralıkla)',
      },
      {
        name: 'Stade de France Cookie Harvester (Puppeteer)',
        value: 'stdefrance_cookie',
        description: 'Arka planda Puppeteer çalıştırarak Stade de France çerezlerini günceller. (API sunucusu başlatmaz)',
      },
    ],
  });

  console.log(`\nSeçilen mod: ${answer}\nNodemon başlatılıyor...\n`);

  const nodemonProcess = spawn('npx', ['nodemon', '--ignore', 'fifa-cookies.json', '--ignore', 'fr-cookies.json', '--ignore', 'fansale-cookies.json', '--ignore', 'fifa-shop-cookies.json', '--ignore', 'stdefrance-cookies.json', '--ignore', 'fr-queueit-targets.json', '--ignore', 'resale-session-puppeteer', '--ignore', 'shop-session-puppeteer', 'src/index.js'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      RUN_MODE: answer,
    },
    shell: true,
  });

  nodemonProcess.on('close', (code) => {
    process.exit(code);
  });
}

start().catch(console.error);
