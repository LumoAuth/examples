# Recipes

The source of the recipes. One folder for each recipe, at the same path as its page: `recipes/approvals/push-approval/` is described by `site/catalog/recipes/approvals/push-approval.mdx`.

The page shows the code of the folder. `site/scripts/build-recipes.mjs` reads each folder and writes the data that the page imports, so the page never holds a copy of the code.

## Run a recipe

```bash
cd recipes
export LUMOAUTH_URL="https://app.lumoauth.dev"     # or https://eu.app.lumoauth.dev
export LUMOAUTH_ORG_ID="acme-corp"
export LUMOAUTH_API_KEY="lmk_..."

npm install                                         # Node.js
python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt
composer install                                    # PHP, into php/vendor
mvn -f java/pom.xml dependency:copy-dependencies -DoutputDirectory=lib

node authorization/check-a-permission/setup.mjs     # creates what the recipe needs
node authorization/check-a-permission/js/check.mjs
```

Go needs no install step, and neither does C#: `go run` and `dotnet run` fetch the SDK.

## What a recipe folder holds

```
recipes/<area>/<name>/
├── recipe.json        what the page shows: the files, the commands, how far each was checked
├── setup.mjs          optional: creates what the recipe needs, through the Admin API
├── js/                one folder for each language
├── python/
├── go/
├── php/
├── java/
├── csharp/
├── http/              curl, in a shell script
└── cli/               the lumo CLI, in a shell script
```

`authorization/check-a-permission` is the model. Copy its shape.

### recipe.json

```json
{
  "env": [
    "LUMOAUTH_URL",
    "LUMOAUTH_ORG_ID",
    { "name": "LUMOAUTH_API_KEY", "text": "An API key with the scope `authz:check`." },
    { "name": "EDITOR_USER_ID", "text": "The ID of a user who holds the permission. The setup script prints it." }
  ],
  "setup": { "file": "setup.mjs", "run": "node authorization/check-a-permission/setup.mjs" },
  "languages": [
    { "key": "js", "files": ["js/check.mjs"], "run": "node authorization/check-a-permission/js/check.mjs", "checked": "run" },
    { "key": "go", "files": ["go/main.go"], "run": "go run ./authorization/check-a-permission/go", "checked": "compiled", "note": "Why it was not run." }
  ],
  "output": "editor: documents.edit -> allowed\nreader: documents.edit -> denied",
  "checkedOn": "2026-11-27",
  "checkNote": "One or two sentences that the page shows above the code. Optional."
}
```

| Field | Meaning |
| --- | --- |
| `env` | The variables that the code reads. A plain name gets its standard text. Give a `text` for every other name. |
| `setup` | Optional. `file` is shown on the page, folded. `run` is the command. `text` replaces the standard sentence. |
| `languages[].key` | `js`, `python`, `go`, `php`, `java`, `csharp`, `http` or `cli`. The `sdks` list of the page must name the same keys. |
| `languages[].id`, `label` | Only when one language has two versions, for example Express and Next.js. The second one gets its own `id` and `label`. |
| `languages[].files` | Paths inside the recipe folder, in reading order. |
| `languages[].run` | The command, as a reader types it in `recipes/`. |
| `languages[].checked` | `run`: it ran against a LumoAuth organization and gave the output of the page. `compiled`: it compiles or passes a type check, and was not run against an organization. `no`: neither. |
| `languages[].note` | One sentence. Required when `checked` is not `run`: say what stopped the run. |
| `steps` | For a recipe with no code (a walk through the portal): `run` when somebody followed the steps on a live organization, else `no`. |
| `output` | What the programs print, with sample values. |

### Status of the page

- `ready`: every language has `checked: "run"`, and a reader who follows the page on a new organization gets the output. `npm run check` refuses `ready` otherwise.
- `draft`: the code is in the folder, and some of it was not run. The page says which part.
- `planned`: no code yet.

## Rules for the code

- A few files for each language. A recipe that needs more is an application.
- Every language does the same steps, in the same order, and prints the same lines.
- Use the SDK where the SDK has the call. Copy names from the source of the published SDK version, not from memory.
- The program reads its settings from the environment. The SDKs read `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY` without help.
- No secret, key or token in a file. Sample data is fictional: Acme, Northwind Labs, `example.com`.
- The first comment of a file says what it does and gives its command.
- A program prints what happened, so that "Check the result" on the page can refer to it. It never prints a whole token or secret.
- A setup script can run twice with the same result. `_lib/admin.mjs` has `ensure()` for that.

### Layout for each language

| Language | Layout | Command |
| --- | --- | --- |
| Node.js | `js/<name>.mjs`. Packages come from `recipes/package.json`. | `node <area>/<name>/js/<file>.mjs` |
| Python | `python/<name>.py`. Packages come from `recipes/requirements.txt`. | `python <area>/<name>/python/<file>.py` |
| Go | `go/main.go`, `package main`. One module for all recipes: `recipes/go.mod`. | `go run ./<area>/<name>/go` |
| PHP | `php/<name>.php`, which loads `__DIR__ . '/../../../php/vendor/autoload.php'`. | `php <area>/<name>/php/<file>.php` |
| Java | `java/<Name>.java`, one class with `main`, no package line. | `java -cp "java/lib/*" <area>/<name>/java/<Name>.java` |
| C# | `csharp/<Name>.cs`, which starts with `#:package LumoAuth@<version>` and `#:property PublishAot=false`. | `dotnet run <area>/<name>/csharp/<Name>.cs` |
| curl | `http/<name>.sh`, POSIX shell, `set -eu`. | `sh <area>/<name>/http/<file>.sh` |
| lumo CLI | `cli/<name>.sh`, POSIX shell, `set -eu`. | `sh <area>/<name>/cli/<file>.sh` |

A recipe for a framework (Next.js, Spring Boot, ASP.NET Core, Laravel, an agent framework) is a small project. It keeps its own dependency file in its language folder, and its command starts with `cd`:

```
cd sign-in/nextjs-server-session/js && npm install && npm run dev
```

List only the files that a reader must read in `files`: the route, the middleware, the settings. Leave out lock files and build settings.

## Check your work

```bash
cd site
node scripts/build-recipes.mjs                                  # reads every recipe.json
node scripts/check-mdx.mjs catalog/recipes/<area>/<name>.mdx    # the page compiles
npm run check                                                   # the catalog rules
```
