exports.readWorkbenchOptions = argv => ({
  renderer: argv.find(arg => arg.startsWith('--renderer='))?.slice('--renderer='.length) || '2d',
  width: Number(argv.find(arg => arg.startsWith('--width='))?.slice('--width='.length) || 1200),
  height: Number(argv.find(arg => arg.startsWith('--height='))?.slice('--height='.length) || 760),
  resultFile: argv.find(arg => arg.startsWith('--result-file='))?.slice('--result-file='.length),
  screenshotFile: argv.find(arg => arg.startsWith('--screenshot='))?.slice('--screenshot='.length)
})
