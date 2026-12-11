import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

const modelsDir = path.resolve(import.meta.dirname, 'public/models');
const NAME_OK = /^[\w-]+$/;

// 開發伺服器的小工具：列出模型、把綁骨調整存回 model.json
function modelTools() {
  return {
    name: 'model-tools',
    configureServer(server) {
      server.middlewares.use('/__models', (req, res) => {
        const names = fs.existsSync(modelsDir)
          ? fs.readdirSync(modelsDir).filter(
              (n) => NAME_OK.test(n) && fs.existsSync(path.join(modelsDir, n, 'model.json')),
            )
          : [];
        const main = names.filter((n) => !(n.endsWith('_side') && names.includes(n.slice(0, -5)))); // 側臉不單獨列出
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(main));
      });
      server.middlewares.use('/__save-model', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          return res.end();
        }
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          try {
            const { name, model } = JSON.parse(body);
            if (!NAME_OK.test(name)) throw new Error('模型名稱不合法');
            const dir = path.join(modelsDir, name);
            if (!fs.existsSync(dir)) throw new Error('找不到模型資料夾');
            const file = path.join(dir, 'model.json');
            if (fs.existsSync(file)) fs.copyFileSync(file, path.join(dir, 'model.backup.json'));
            fs.writeFileSync(file, JSON.stringify(model, null, 2));
            res.end('ok');
          } catch (e) {
            res.statusCode = 400;
            res.end(String(e.message || e));
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [modelTools()],
  server: { port: 5173 },
});
