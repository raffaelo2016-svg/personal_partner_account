"""Provision VAPID once in persistent volumes. Only the worker can read the private PEM."""

import os
from base64 import urlsafe_b64encode
from pathlib import Path


def prepare(private: Path, public: Path):
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from py_vapid import Vapid

    if not private.exists():
        if public.exists():
            raise RuntimeError("Missing private VAPID key. Restore the worker volume before deploying.")
        key = ec.generate_private_key(ec.SECP256R1())
        data = key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        )
        with os.fdopen(os.open(private, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as out:
            out.write(data)
    private_key = serialization.load_pem_private_key(private.read_bytes(), password=None)
    if not isinstance(private_key, ec.EllipticCurvePrivateKey) or not isinstance(private_key.curve, ec.SECP256R1):
        raise RuntimeError("Invalid VAPID key")
    Vapid.from_file(str(private))
    raw = private_key.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    encoded = urlsafe_b64encode(raw).rstrip(b"=")
    if public.exists():
        if public.read_bytes() != encoded:
            raise RuntimeError("VAPID public key mismatch")
    else:
        public.write_bytes(encoded)


if __name__ == "__main__":
    prepare(Path("/var/lib/team-private/vapid.pem"), Path("/var/lib/team-public/key"))
