#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import application from '../../../package.json' with { type: 'json' };
import manifest from '../package.json' with { type: 'json' };
import { parseLocalApplicationArguments } from '../arguments.mts';

const HELP = `WHOISleuth local application

Usage:
  whoisleuth-local --workspace <directory> [--port <0-65535>] [--offline]
  whoisleuth-local --workspace <new-directory> --init [--port <0-65535>] [--offline]
  whoisleuth-local --workspace <directory> --check-workspace
  whoisleuth-local --workspace <directory> --check-contents
  whoisleuth-local --version

Use Node.js 24.19 or newer. The application listens only on 127.0.0.1.
Port 0 selects an available port; an explicit port preserves browser preferences.
Port 80 is refused, because browsers leave it out of the address a workspace checks.
Open the private launch link printed in this terminal. No hosting password is used.
Saved records, drafts and retained files live in the selected folder, not IndexedDB.
The workspace is not encrypted; protect the folder and use encrypted portable backups.
--init creates a new workspace and never overwrites an existing file.
--offline disables product collection. Without it, existing explicit network actions use this machine.
--check-workspace checks an existing, stopped workspace's header, access and journal without starting the app or reading saved records.
--check-contents also reads a stopped workspace, without changing it, and verifies its database, saved collections and original files. It prints counts and formats, not records.
It also says when opening the workspace would convert it. Copy the stopped folder first: the copy keeps the saved formats and the original files.
Stop with Ctrl+C before moving, deleting or copying the workspace folder.
Exit 0 means normal completion; exit 2 means invalid input or an operation failure.
`;

try {
  const options = parseLocalApplicationArguments(process.argv.slice(2));
  if (options.operation === 'help') process.stdout.write(HELP);
  else if (options.operation === 'version') process.stdout.write(`${manifest.version}\n`);
  else {
    const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
    if (major < 24 || major === 24 && minor < 19) throw new Error('The local application requires Node.js 24.19 or newer.');
    if (options.operation === 'check') {
      const { checkLocalApplicationContents, checkLocalApplicationWorkspace, localApplicationOpening } = await import('../../../lib/local-application-store.mts');
      if (options.contents) {
        const collections = await checkLocalApplicationContents(options.workspace);
        const rows = collections.map(({ label, records, savedVersion, currentVersion, files }) => `${label}: ${records} ${records === 1 ? 'record' : 'records'}`
          + (savedVersion === currentVersion ? '' : `, saved in format ${savedVersion}; this version uses format ${currentVersion}`)
          + (files && files.checked + files.missing ? `, ${files.checked} of ${files.checked + files.missing} original files present and verified` : ''));
        const opening = localApplicationOpening(collections);
        const afterwards = opening.wayBack === 'closed' ? `WHOISleuth ${opening.earlier} and earlier cannot open it after that`
          : opening.wayBack === 'read' ? `WHOISleuth ${opening.earlier} can only read it after that` : 'The version that saved it may not open it after that';
        if (opening.reviewed) {
          rows.push(...opening.added.map(({ label, currentVersion }) => `${label}: not saved yet; opening this workspace adds an empty collection in format ${currentVersion}`),
            'Opening this workspace shows a review first. It is converted only when you choose "Convert and open" there.',
            opening.wayBack === 'read' ? `${afterwards}.` : `${afterwards}. An earlier version refuses all of it, including Cases.`,
            'Before you open it, copy the whole workspace folder while the application is stopped. The copy keeps the saved formats and the original files.');
        } else if (opening.converts) rows.push(`This workspace holds no records, so opening it converts it without a review. ${afterwards}.`);
        process.stdout.write(`Workspace contents check passed. Nothing was changed.\n${rows.length ? rows.join('\n') : 'No collections are saved yet.'}\n`);
      } else {
        await checkLocalApplicationWorkspace(options.workspace);
        process.stdout.write('Workspace header and filesystem access checks passed. No transaction journal was seen. Database contents were not checked. Use --check-contents to check them.\n');
      }
    } else {
      const [{ app }, { startLocalApplication }] = await Promise.all([import('../../../server.mts'), import('../../../lib/local-application-host.mts')]);
      const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
      const instance = await startLocalApplication({ ...options, application: app, buildDirectory: path.join(root, 'frontend/build') });
      let closing = false;
      const stop = () => {
        if (closing) return;
        closing = true;
        if (process.connected) process.disconnect();
        void instance.close().then(() => { process.off('SIGINT', stop); process.off('SIGTERM', stop); })
          .catch(() => { process.stderr.write('The local application could not confirm a clean shutdown. Inspect the workspace before restarting.\n'); process.exitCode = 2; });
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      if (process.connected) {
        process.once('disconnect', stop);
        process.on('message', message => { if (message === 'stop') stop(); });
      }
      process.stdout.write(`WHOISleuth ${application.version}, local package ${manifest.version}\nFilesystem workspace: ${instance.directory}\n${options.offline ? 'Offline collection mode.' : 'Network collection remains explicit.'}\nOpen this private launch link:\n${instance.launchUrl}\nStop with Ctrl+C before moving the workspace.\n`);
    }
  }
} catch (cause) {
  // Native paths and stacks are not exposed. Argument errors contain only the
  // selected option names; workspace errors already use bounded descriptions.
  const message = cause instanceof Error && (cause instanceof TypeError || 'code' in cause && String(cause.code).startsWith('LOCAL_DATA_'))
    ? cause.message.replace(/[\u0000-\u001f\u007f]/gu, '').slice(0, 500) : 'The local application could not start. Check the runtime, production build, selected folder and private filesystem permissions.';
  process.stderr.write(`Local application error: ${message}\n`); process.exitCode = 2;
}
