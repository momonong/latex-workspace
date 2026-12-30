"""Synthetic tests only. Run python3 -B -m unittest inside this directory."""
import json
import socket
import sqlite3
import threading
import time
import unittest
from unittest.mock import patch
import uuid
import relay


class Guard(unittest.TestCase):
    def setUp(self):
        now = int(time.time())
        self.conf = dict(plan='free_trial', freeCents=19000, purchasedCents=0, autoRecharge=False,
                         paymentMethod=False, key='sk-proj-' + 'x'*40, project='proj_' + 'x'*12,
                         checked=now-1, stop=now+600, expiry=now+100000)
        self.r = relay.Relay(self.conf, ':memory:')
        self.addCleanup(self.r.db.close)
        self.msg = dict(op='write', grantId='writing-trial-1', requestId=str(uuid.uuid4()),
                        instruction='Rewrite', text='A triangle.')
        self.response = dict(model=relay.MODEL, status='completed', service_tier='default',
                             usage=dict(input_tokens=17, output_tokens=3, total_tokens=20),
                             output=[dict(type='message', role='assistant',
                                          content=[dict(type='output_text', text='Triangle.')])])
        mock = patch.object(relay, 'send', return_value=self.response)
        self.send = mock.start()
        self.addCleanup(mock.stop)

    def test_ineligible(self):
        for changes in [dict(autoRecharge=True), dict(paymentMethod=True), dict(plan='paid'),
                        dict(purchasedCents=1), dict(freeCents=14999), dict(stop=time.time()-1),
                        dict(checked=0), dict(expiry=self.conf['stop']+86399)]:
            with self.assertRaises(ValueError):
                relay.grant(self.conf | changes, time.time())
        with self.assertRaises(ValueError):
            relay.grant(self.conf, self.conf['stop'])
        self.send.assert_not_called()

    def test_payload(self):
        for changes in [dict(model='other'), dict(grantId='other'), dict(text='a'*12001),
                        dict(instruction=' '), dict(key='injected'), dict(tools=[])]:
            with self.assertRaises(ValueError):
                self.r.handle(self.msg | changes)
        self.send.assert_not_called()
        result = self.r.handle(self.msg)
        self.assertEqual(result, dict(text='Triangle.', costMicros=27))
        body = self.send.call_args.args[1]
        self.assertFalse(body['store'])
        self.assertNotIn('tools', body)
        self.assertEqual(body['max_output_tokens'], 4096)
        with self.assertRaises(sqlite3.IntegrityError):
            self.r.handle(self.msg)
        self.send.assert_called_once()

    def test_last_reservation(self):
        self.r.db.execute('INSERT INTO requests VALUES (?, ?, 0)', ('prior', relay.CAP-relay.HOLD))
        self.r.handle(self.msg)
        with self.assertRaises(ValueError):
            self.r.status()

    def test_timeout_stops_following_calls(self):
        self.send.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            self.r.handle(self.msg)
        self.assertEqual(self.r.db.execute('SELECT micros, pending FROM requests').fetchone(), (relay.HOLD, 1))
        with self.assertRaises(ValueError):
            self.r.handle(self.msg | dict(requestId=str(uuid.uuid4())))
        self.send.assert_called_once()

    def test_response_checks(self):
        for changes in [dict(status='incomplete'), dict(service_tier='priority'), dict(model='other'),
                        dict(usage=dict(input_tokens=10, output_tokens=1, total_tokens=2)),
                        dict(output=[dict(type='tool')])]:
            with self.assertRaises(ValueError):
                relay.settle(self.response | changes)
        self.response['usage'] = dict(input_tokens=64000, output_tokens=4096, total_tokens=68096)
        self.assertEqual(relay.settle(self.response)['costMicros'], 66432)

    def test_private_socket(self):
        for uid in [-1, relay.os.getuid()]:
            with self.subTest(uid=uid):
                s, c = socket.socketpair()
                with c:
                    c.sendall(json.dumps({'op': 'status'}).encode()+b'\n')
                    relay.serve(self.r, s, threading.Semaphore(), uid)
                    self.assertEqual(json.loads(c.recv(1024)), None if uid == -1 else self.r.status())
