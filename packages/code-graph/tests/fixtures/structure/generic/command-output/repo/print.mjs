import process from 'node:process';

const outputs = {
  version: 'fixture 1.2.3',
  summary: 'files: 3\r\nlines: 42\n\n',
};
process.stdout.write(outputs[process.argv[2]] ?? '');
