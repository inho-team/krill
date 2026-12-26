# SSH host settings comparison

The general settings and the shared advanced input form in the [pinned Orca source](https://github.com/stablyai/orca/tree/2bff2a6317e7cfbd7edc011fe96d4649975b696e/src/renderer/src/components/settings/ssh) were checked together. The numbers in the table below are the original line numbers of the 49 items whose category is `ssh` in the [table of controls](controls.tsv). They include cancel buttons and duplicate menus, so do not compute a porting rate from the number of rows.

| Source file | Line numbers | What Pitter can do and what still differs |
| --- | --- | --- |
| SshPaneToolbar | 72, 76, 82, 91 | Manual adding is supported. Refresh only fetches the registered list. There is no menu for importing a config file or restoring deleted targets. |
| SshPaneToolbar | 147, 163, 166, 176 | Selecting several items to test or remove is not available. |
| SshPaneToolbar | 223, 240 | Search by name. Clearing the text or pressing Escape removes the filter. |
| SshHostDeltaMoveDialog | 151, 154 | Moving additional projects is not provided. |
| SshHostKeepServerVersionDialog | 80, 83 | Keeping the remote server version is not provided. |
| SshHostRecoverServerAction | 185, 221 | Server recovery is not provided. |
| SshHostRestartServerAction | 88, 91 | Server restart is not provided. |
| SshTargetServerStatus | 65, 76, 82, 114, 117, 123, 128, 133, 138 | The SSH connection status can be checked. Moving projects of managed servers, version conflicts and recovery are not covered. |
| SshDestructiveActionDialog | 98, 101 | Before removing an individual host, you can check its name and what is affected, or cancel. |
| SshManagedHostRemoveDialog | 74, 77 | Editing and removing managed hosts is blocked. It does not take you directly to the management screen. |
| SshRestoreRemovedHostsDialog | 96, 106 | Names of hosts removed through the remote API can be looked up, but restoring is not provided. |
| SshTargetCard | 173, 180, 186 | Connects after the user confirms. It cannot connect again while connecting. Disconnecting is done in Orca. |
| SshTargetCard | 211, 259, 273, 285, 295 | Editing and removing are done one at a time. Checking the status only reads the existing status. A real connection test and multiple selection are not provided. |
| SshTargetForm | 167, 178, 196, 207, 224, 255, 258 | Edits the name, address, user, port and private key file path, with review or cancel before saving. A user and port written in the address go to their own fields when input ends. |
| SshTargetList | 112 | There is no bulk selection by source (manual registration or config file). Editing an imported item says that it becomes manually managed. |

## Shared advanced input form and remote API

The [shared input form](https://github.com/stablyai/orca/blob/2bff2a6317e7cfbd7edc011fe96d4649975b696e/src/renderer/src/components/ssh-host-form/SshHostAdvancedFields.tsx) and the [edit request schema](https://github.com/stablyai/orca/blob/2bff2a6317e7cfbd7edc011fe96d4649975b696e/src/shared/rpc-contract/ssh/ssh-params.ts) cover different ranges.

| Group | Remote fields | How they are handled |
| --- | --- | --- |
| Target | label, configHost, host, username, port | The alias and the real address are distinguished, and the port is limited to 1–65535. |
| Authentication | identityFile, identityAgent, identitiesOnly, gssapiAuthentication | Takes key and socket paths on the device. There is no field for private key contents or a passphrase. |
| Jump | jumpHost, proxyCommand | An existing command is not sent to the browser. Leaving the value empty keeps it, and a separate checkbox deletes it. |
| Connection reuse | systemSshConnectionReuse, systemSshProxyConnectionReuse | With system SSH connection reuse off, the proxy reuse setting for Windows cannot be changed. |
| Runtime | relayGracePeriodSeconds, remoteRuntime | Allows 0 or 60–604800 seconds. Choose the device default, the pinned Node.js or the legacy environment. |
| Device control | allowRemoteCliControl | On by default for a new host, as in the original form. The permission is shown again before saving. Linking it with the browser routing policy remains. |

`reconnectOnLaunch`, the option to reconnect at startup, is in the original form, but the remote edit request in this version does not accept it. For older hosts without a registration generation, only the name and status can be viewed. Before a change, the latest contents are read again and the registration generation and any edits are checked. Reading again and writing are separate requests.

See also the [input screen](../../../apps/web/src/settings/SshPanel.tsx), [input value handling](../../../apps/web/src/settings/ssh-fields.ts), [remote calls](../../../packages/orca-client/src/ssh-settings.ts) and [validation rules](../../../packages/protocol/src/ssh-settings.ts). No test was done that makes an SSH connection on a real device or changes its host list.
