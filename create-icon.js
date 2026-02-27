// Create a minimal valid PNG icon (1024x1024 blue square)
import fs from 'fs';

// Valid minimal 1x1 blue PNG
const minimalPNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);

fs.writeFileSync('icon.png', minimalPNG);
console.log('Created minimal icon.png');
