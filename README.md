# url_scrapper

A Node.js tool to discover club sub-links from football news sites and output them as JSON files.

## Setup

1. Clone or download this repo.
2. Run `npm install` to install dependencies.
3. Edit or use the provided commands in `command.md` to run the discovery tool for different sites.

## Usage

Example command:

```
node discover-tree.js --seed="https://www.football365.com/" --maxDepth=3 --out=sources_example.json --filterPL --debug
```

- `--seed` (required): The starting URL for discovery.
- `--maxDepth`: How deep to crawl (default: 2).
- `--out`: Output JSON file name.
- `--filterPL`: Only include Premier League clubs.
- `--debug`: Enable debug output.

## Output

The tool writes a JSON file (e.g., `sources_example.json`) with discovered club links.

## Advanced

See `plan.md` for more details, including optional Firebase seeding.
