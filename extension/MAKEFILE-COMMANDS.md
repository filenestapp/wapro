# WA Plus Extension - Makefile Quick Reference

## Quick Start

```bash
# Show all available commands
make help

# Quick start (install + build)
make quick-start

# Quick distribution (install + CRX)
make quick-dist
```

## Common Commands

### Building

```bash
make build           # Build for development
make build-prod      # Build for production
make clean           # Clean build artifacts
```

### Packaging

```bash
make package         # Create standalone package (default)
make package-crx     # Create CRX file (drag-and-drop)
make package-node    # Create Node.js package
make package-all     # Create all package types
```

### Distribution

```bash
make dist            # Production build + standalone package
make dist-crx        # Production build + CRX file
```

### Development

```bash
make dev             # Start development server
make install-extension  # Install extension locally
```

## Command Aliases

```bash
make h               # Alias for 'help'
make crx             # Alias for 'package-crx'
make standalone      # Alias for 'package-standalone'
make node            # Alias for 'package-node'
make all             # Alias for 'package-all'
```

## Package Types Comparison

| Command | Output | User Requirements | Use Case |
|---------|--------|-------------------|----------|
| `make package-crx` | `.crx` file | None (drag & drop) | ⭐ Easiest distribution |
| `make package-standalone` | `.zip` + scripts | None | ⭐ Internal distribution |
| `make package-node` | `.zip` + Node.js script | Node.js 16+ | Advanced users |

## Workflows

### Development Workflow

```bash
# Initial setup
make dev-setup

# Development
make dev

# Test locally
make install-extension
```

### Release Workflow

```bash
# Complete release process
make workflow-release

# This does:
# 1. Clean build artifacts
# 2. Build for production
# 3. Create all package types
```

### Quick Distribution

```bash
# For fastest distribution
make quick-dist

# This creates:
# - wa-plus-extension.crx (ready to distribute)
```

## Package Management

```bash
# Install dependencies
make install

# Check for outdated packages
make check-deps

# Update dependencies
make update-deps
```

## Security

```bash
# Check for vulnerabilities
make security-check

# Fix vulnerabilities
make security-fix

# Backup signing key
make backup-key
```

## Testing & Linting

```bash
# Run tests
make test

# Run linter
make lint

# Fix linting issues
make lint-fix

# Format code
make format
```

## Version Management

```bash
make version-patch    # 1.0.0 → 1.0.1
make version-minor    # 1.0.0 → 1.1.0
make version-major    # 1.0.0 → 2.0.0
```

## Cleaning

```bash
make clean           # Clean build artifacts
make clean-all       # Clean everything (including node_modules, keys, packages)
```

## Project Info

```bash
make info            # Show project information
make docs            # Show documentation links
```

## Most Used Commands

```bash
# 1. Development setup (first time)
make dev-setup

# 2. Build extension
make build-prod

# 3. Create distribution package
make package-crx      # or: make package-standalone

# 4. Clean everything
make clean-all
```

## Tips

1. **Use Tab completion:** Type `make ` and press Tab twice to see available targets
2. **Check what a command does:** Read the Makefile to see command details
3. **Chain commands:** `make clean && make build-prod && make package-crx`
4. **Use workflows:** `make workflow-release` for complete release process

## Troubleshooting

**Make command not found:**
- macOS: `xcode-select --install`
- Linux: `sudo apt install build-essential` (Ubuntu/Debian)

**Permission denied on scripts:**
- Makefile doesn't require execute permissions
- Scripts are called via npm, which handles permissions

**Color codes showing in terminal:**
- This is normal, colors should work in most terminals
- If problematic, remove color codes from Makefile

---

**For more details:**
- Run `make help` to see all commands
- Check CRX-INSTALLATION.md for CRX details
- Check INSTALLATION.md for general installation guide
