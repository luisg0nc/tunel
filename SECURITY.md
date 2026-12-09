# Security policy

## Report a problem

Report it in private. Open this repository's Security tab and press "Report a vulnerability", or go straight to
[the form](https://github.com/luisg0nc/tunel/security/advisories/new). Please don't open a public issue, a pull
request or a discussion about it.

Say what someone could do with the problem, how to make it happen, and which version you used.

## Versions that get fixes

Only the newest release.

## What counts

tunel is a MOLDA toolkit. A toolkit is trusted code: it runs with your rights and MOLDA doesn't sandbox it. So
the fact that tunel can run programs and read your files is not a vulnerability. A way for someone else to make it
do so is one, for example through a project folder or a file that you open.

A problem in MOLDA itself goes to [MOLDA's repository](https://github.com/luisg0nc/molda/security/advisories/new).

## Checks on this repository

- CodeQL scans the code through GitHub's default setup, so there is no CodeQL workflow file here.
- Dependabot raises alerts and opens pull requests for dependencies.
- Dependency review runs on each pull request.
- Secret scanning and push protection are on.
