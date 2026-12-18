const { execSync } = require('child_process');

const filesToCheck = [
    'index.js',
    'api-server.js',
    'deploy-commands.js'
];

let hasError = false;

for (const file of filesToCheck) {
    try {
        execSync(`node --check ${file}`, { stdio: 'inherit' });
        console.log(`OK: ${file}`);
    } catch (error) {
        console.error(`Error checking ${file}`);
        hasError = true;
    }
}

if (hasError) {
    process.exit(1);
}
