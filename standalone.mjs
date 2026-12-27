// Inline the production entry for file:// use. Vite already embeds the
// worklet, worker and fonts. Keep the normal dist entry for HTTP hosting.
import { readFileSync, writeFileSync } from 'node:fs'
const read = (path) => readFileSync('dist/' + path, 'utf8')
const html = read('index.html')
  .replace(
    /<script [^>]*src="\/?([^"]+)"[^>]*><\/script>/,
    (_, path) =>
      '<script type="module">' + read(path).replace(/<\/script/gi, '<\\/script') + '</script>',
  )
  .replace(/<link [^>]*href="\/?([^"]+\.css)"[^>]*>/, (_, path) => '<style>' + read(path) + '</style>')
const licenses = ['react', 'react-dom', 'scheduler', 'lucide-react', '@fontsource-variable/dm-sans']
  .map((name) => name + '\n' + readFileSync('node_modules/' + name + '/LICENSE', 'utf8'))
  .join('\n\n')
writeFileSync('dist/LICENSES.txt', licenses)
writeFileSync('dist/Landline.html', html + '\n<!--\n' + licenses.replaceAll('--', '—') + '\n-->')
