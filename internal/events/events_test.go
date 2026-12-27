package events

import (
	"testing"
	"time"
)

func TestSubscribeFiltered(t *testing.T) {
	b := NewBus()
	ch, unsub := b.SubscribeFiltered(4, "frp.*", "metrics.tick")
	defer unsub()

	// Flood with non-matching events; none should enter ch.
	for i := 0; i < 100; i++ {
		b.Publish("log", i)
		b.Publish("device.online", i)
		b.Publish("audit", i)
	}
	b.Publish("frp.node.offline", "n1")
	b.Publish("metrics.tick", "t1")

	got := []string{}
	for i := 0; i < 2; i++ {
		select {
		case ev := <-ch:
			got = append(got, ev.Type)
		case <-time.After(time.Second):
			t.Fatalf("timed out waiting for event %d", i)
		}
	}
	if got[0] != "frp.node.offline" || got[1] != "metrics.tick" {
		t.Fatalf("unexpected events: %v", got)
	}
	select {
	case ev := <-ch:
		t.Fatalf("unexpected extra event: %v", ev)
	default:
	}
}

func TestSubscribeReceivesAll(t *testing.T) {
	b := NewBus()
	ch, unsub := b.Subscribe(4)
	defer unsub()

	b.Publish("log", "a")
	b.Publish("device.online", "b")
	for _, want := range []string{"log", "device.online"} {
		select {
		case ev := <-ch:
			if ev.Type != want {
				t.Fatalf("got %s, want %s", ev.Type, want)
			}
		case <-time.After(time.Second):
			t.Fatalf("timed out waiting for %s", want)
		}
	}
}
