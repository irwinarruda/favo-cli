if (process.argv.includes('--wait')) setInterval(() => {}, 1000);
else console.log(process.env.FAKE_FAVO_VERSION ?? '9.9.9');
