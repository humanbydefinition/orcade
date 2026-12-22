# Orcade Security Policy

## Supported versions

Orcade is in active development. Security fixes are prepared for the current plugin version distributed from `main`. [Installation instructions](README.md#install)

| Version or channel | Supported |
| --- | --- |
| Current plugin version from `main` | Yes |
| Older versions and commits | No |
| `dev` snapshots, forks, and local modifications | No |

If you are unsure whether a supported version is affected, send a report with the version or commit you tested.

## Reporting a vulnerability

Send suspected vulnerabilities privately to the maintainers. Use `Orcade security` in the subject. Keep the report and any follow-up details in the private email thread while the maintainers investigate. [hello@textmode.art](mailto:hello@textmode.art)

Include as much of the following as you can:

- A description of the issue and the part of Orcade it affects, such as the sidebar, editor, worker, ROM import, save handling, or screenshot export.
- The Orcade version or commit, the Orca Desktop version, your operating system, and any relevant plugin settings.
- Steps to reproduce the issue with a minimal test case, including any relevant logs or screenshots.
- The observed impact, the conditions needed for it to occur, and who or what may be affected.
- Any mitigation or candidate fix you have identified.

Use test data in attachments. Remove credentials, personal information, private paths, and private ROMs or saves. Tell the maintainers if they need sensitive material to confirm the issue so you can arrange a private way to share it.

## What to expect

The maintainers aim to acknowledge reports within five business days. They review the report, confirm which versions are affected, and may ask you for more information. For confirmed vulnerabilities, they work on a fix or mitigation for the supported version and share relevant updates with you during the investigation.

The time to confirm and resolve a report depends on its severity, complexity, and maintainer availability.

## Disclosure process

Orcade follows coordinated disclosure. Give the maintainers time to investigate and make a fix or mitigation available before publishing details. If you have a disclosure deadline, mention it in your report so the maintainers can discuss timing with you.

After a fix or mitigation is available, the maintainers may publish a GitHub security advisory or release notes describing the affected versions, impact, and steps users can take. The maintainers include reporter credit when appropriate and with the reporter's consent.

## Scope

This policy covers the Orcade plugin distributed from `main`, including its sidebar and editor, trusted worker, local library and save handling, and the bundled emulator code as shipped in the plugin.

For an issue in Orca Desktop, an upstream emulator, or another dependency, use that project's security reporting process. Also contact Orcade's maintainers privately if the issue affects the supported Orcade plugin so they can assess its impact here.

Use GitHub Issues for ordinary bugs, feature requests, and usage questions. [Orcade issues](https://github.com/humanbydefinition/orcade/issues)
