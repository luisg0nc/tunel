# Contributing to tunel

Thank you for helping. [tunel's page](https://molda.luisg.me/tunel/) says what it is for.

## Bugs and ideas

Open an issue and fill in the form. A security problem is different: report it in private, as
[SECURITY.md](SECURITY.md) says. A problem in MOLDA itself belongs in
[MOLDA's repository](https://github.com/luisg0nc/molda/issues).

## Pull requests

For anything bigger than a small fix, open an issue first, so that we can agree on it before you spend the time.

1. Make your branch from `dev` and open the pull request into `dev`. `main` holds the last release. Dependabot's
   version updates go into `dev` too. Its security updates go to the default branch.
2. Set up and test as the [README](README.md) says under "Work on it". Run the engine's tests too if you changed the
   engine.
3. Add a test for what you change.
4. If you change a dependency, commit the lock file with it. Leave `three` and `@types/three` as they are: MOLDA hands
   a toolkit its own copy of three.js, and that version is part of the SDK's contract.

tunel uses nothing of MOLDA's but `@molda/sdk`. Please keep it that way.

## Licence and conduct

What you contribute is under the [Apache-2.0 licence](LICENSE), like the rest of tunel. If you copy code from
another project, say so in the pull request, with its licence. Everyone here follows the
[code of conduct](CODE_OF_CONDUCT.md).
