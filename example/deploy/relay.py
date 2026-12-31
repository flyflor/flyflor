"""Publish the current SSH listener under the gateway's private Unix socket path."""
import errno
import fcntl
import grp
import os
from pathlib import Path
import pwd
import re
import signal
import socket
import stat
import sys


def publish(source, directory, owner, group, credential):
    original = source.lstat()
    if not stat.S_ISSOCK(original.st_mode) or original.st_uid != os.geteuid():
        raise SystemExit("Unexpected SSH listener")
    target = directory / "provider.sock"
    current = source
    lock = None
    try:
        if os.path.lexists(credential):
            raise SystemExit("The server already has a model credential")
        try:
            directory.mkdir(mode=0o700)
        except FileExistsError:
            pass
        lock = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Flyflor model link already active")
        info = os.fstat(lock)
        if info.st_uid != os.geteuid() or info.st_mode & 0o022:
            raise SystemExit("Unsafe relay directory")
        os.fchown(lock, -1, group)
        os.fchmod(lock, 0o710)
        if os.path.lexists(target):
            previous = target.lstat()
            if (not stat.S_ISSOCK(previous.st_mode) or previous.st_uid != owner
                    or previous.st_gid != group or stat.S_IMODE(previous.st_mode) != 0o600):
                raise SystemExit("Refusing to replace an unexpected relay file")
            # Also protect an existing listener created without a lock. Only a
            # refused connection proves that this particular socket is stale.
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as probe:
                probe.setblocking(False)
                if probe.connect_ex(str(target)) != errno.ECONNREFUSED:
                    raise SystemExit("Flyflor model link already active")
            if not os.path.samestat(previous, target.lstat()):
                raise SystemExit("The previous listener changed")
        source.chmod(0o600)
        os.chown(source, owner, group, follow_symlinks=False)
        os.replace(source, target)
        current = target
        print("Flyflor model link ready", flush=True)
        while os.read(0, 4096):
            pass
    finally:
        try:
            if os.path.lexists(current) and os.path.samestat(original, current.lstat()):
                current.unlink()
        finally:
            if lock is not None:
                os.close(lock)


def stop(*_):
    raise SystemExit(0)


if __name__ == "__main__":
    if os.geteuid() or not re.fullmatch(r"[0-9a-f]{32}", sys.argv[1]):
        raise SystemExit("Expected root and a relay identifier")
    for event in (signal.SIGHUP, signal.SIGTERM, signal.SIGINT):
        signal.signal(event, stop)
    publish(Path("/run/flyflor-" + sys.argv[1] + ".sock"), Path("/run/flyflorlink"),
            pwd.getpwnam("flyflorweb").pw_uid, grp.getgrnam("flyflorweb").gr_gid,
            "/etc/flyflor/model.cred")
