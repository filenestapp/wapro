# Build Instructions

This document describes how to build the WA Plus Server application.

## Prerequisites

- Go 1.21 or later
- Make

## Quick Start

### Build for current OS
```bash
make build
```
Output: `build/wa-plus-server`

### Build for Linux (AMD64)
```bash
make build-linux
```
Output: `build/wa-plus-server-linux-amd64`

### Build for Linux (ARM64)
```bash
make build-linux-arm64
```
Output: `build/wa-plus-server-linux-arm64`

### Build for all platforms
```bash
make build-all
```
Output:
- `build/wa-plus-server` (current OS)
- `build/wa-plus-server-linux-amd64`
- `build/wa-plus-server-linux-arm64`

## Available Make Commands

| Command | Description |
|---------|-------------|
| `make run` | Run the application in development mode |
| `make build` | Build for current OS |
| `make build-linux` | Build for Linux AMD64 |
| `make build-linux-arm64` | Build for Linux ARM64 |
| `make build-all` | Build for all platforms |
| `make migrate-linux` | Build the database tool for Linux AMD64 (`cmd/migrate`, does not change the schema) |
| `make clean` | Remove build directory |
| `make stop` | Stop running server |
| `make restart` | Restart server |

## Build Output

All built binaries are placed in the `build/` directory:

```
build/
├── wa-plus-server              # Current OS binary
├── wa-plus-server-linux-amd64  # Linux AMD64 binary
└── wa-plus-server-linux-arm64  # Linux ARM64 binary
```

## Build Optimizations

The build process includes:
- **Version embedding**: Git tag/commit hash is embedded in the binary
- **Binary size reduction**: `-s -w` flags strip debug info
- **Cross-compilation**: Support for multiple architectures

## Running the Built Binary

### Current OS
```bash
./build/wa-plus-server
```

### Linux (after deploying)
```bash
./build/wa-plus-server-linux-amd64
```

## Environment Configuration

The server requires configuration via environment variables or a `.env` file. See the main README for configuration details.

## Deployment

For deploying to Linux servers:

1. Build for Linux:
   ```bash
   make build-linux
   ```

2. Copy the binary to your server:
   ```bash
   scp build/wa-plus-server-linux-amd64 user@server:/path/to/deploy/
   ```

3. On the server, make it executable and run:
   ```bash
   chmod +x wa-plus-server-linux-amd64
   ./wa-plus-server-linux-amd64
   ```

## Clean Build

To start fresh:
```bash
make clean
make build-all
```
