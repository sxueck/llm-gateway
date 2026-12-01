const fs = require('fs');
const path = require('path');
const subsetFont = require('subset-font');

const srcDir = path.resolve(__dirname, '../src');
const inputFont = path.resolve(__dirname, '../assets/font/MiSans-Medium.woff');
const outputDir = path.resolve(__dirname, '../public/assets/font');
const outputFont = path.join(outputDir, 'MiSans-Medium.woff2');

// 已经是 woff2 的静态字体（拉丁文 Geist 三字重 + 等宽 GeistMono）不需要子集化，
// 但目录被 gitignore，构建前原样复制过去，和 MiSans 子集走同一条产出路径。
const STATIC_FONTS = [
  'Geist-Regular.woff2',
  'Geist-Medium.woff2',
  'Geist-Bold.woff2',
  'GeistMono-Regular.woff2',
];

const textExtensions = ['.vue', '.ts', '.js', '.json', '.html'];

function collectText(dir) {
  let chars = new Set();

  function walk(currentDir) {
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (textExtensions.some(ext => entry.name.endsWith(ext))) {
        const content = fs.readFileSync(fullPath, 'utf-8');
        for (const char of content) {
          chars.add(char);
        }
      }
    }
  }

  walk(dir);
  return [...chars].join('');
}

function isNewer(candidate, reference) {
  return (
    fs.existsSync(candidate) &&
    fs.statSync(candidate).mtimeMs >= fs.statSync(reference).mtimeMs
  );
}

async function main() {
  if (!fs.existsSync(inputFont)) {
    console.error(`Font not found: ${inputFont}`);
    process.exit(1);
  }

  fs.mkdirSync(outputDir, { recursive: true });

  if (isNewer(outputFont, inputFont)) {
    console.log('Subset font is up-to-date, skipping');
  } else {
    console.log('Collecting text from source files...');
    const sourceText = collectText(srcDir);

    // Always include ASCII printable and common punctuation / CJK symbols to be safe
    const ascii = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const punctuation =
      ' .,;:!?-—–/\\()[]{}<>"\'‘’“”«»@#$%&*+=_|~`·•…©®™°′″';
    const cjkPunctuation =
      '，。、；：！？（）【】「」『』《》“”‘’—…·￥'; // common CJK punctuation

    const allText = Array.from(
      new Set(sourceText + ascii + punctuation + cjkPunctuation)
    ).join('');

    console.log(`Collected ${allText.length} unique characters`);

    const fontBuffer = fs.readFileSync(inputFont);
    const subsetBuffer = await subsetFont(fontBuffer, allText, {
      targetFormat: 'woff2',
    });

    fs.writeFileSync(outputFont, subsetBuffer);

    const inputSize = fs.statSync(inputFont).size;
    const outputSize = subsetBuffer.length;
    const reduction = ((1 - outputSize / inputSize) * 100).toFixed(1);

    console.log(`Input:  ${(inputSize / 1024 / 1024).toFixed(2)} MB`);
    console.log(`Output: ${(outputSize / 1024 / 1024).toFixed(2)} MB`);
    console.log(`Reduced by ${reduction}%`);
  }

  for (const name of STATIC_FONTS) {
    const source = path.resolve(__dirname, '../assets/font', name);
    const target = path.join(outputDir, name);
    if (!fs.existsSync(source)) {
      console.error(`Font not found: ${source}`);
      process.exit(1);
    }
    if (!isNewer(target, source)) {
      fs.copyFileSync(source, target);
      console.log(`Copied ${name}`);
    }
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
