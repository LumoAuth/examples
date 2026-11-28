"""An MCP server on FastMCP that accepts only DPoP-bound tokens. The code has
no DPoP setting: the provider reads the switch from the registration.

    python mcp-servers/dpop/python/server.py

It listens on http://localhost:3003/mcp, the resource URI of the registration.
"""

import os

from fastmcp import FastMCP
from lumoauth_fastmcp import LumoAuthProvider, current_caller

# The provider checks the proof of each request: the method, the address, the
# hash of the token, and that the key of the proof is the key of the token.
mcp = FastMCP("Payments", auth=LumoAuthProvider())


@mcp.tool
def whoami() -> str:
    """Say who is calling."""
    caller = current_caller()
    # dpop_thumbprint is the thumbprint of the key that the token is bound to.
    return f"{caller.sub}, key {caller.dpop_thumbprint}"


if __name__ == "__main__":
    mcp.run(transport="http", port=int(os.environ.get("PORT", "3003")))
