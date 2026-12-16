package store

import (
	"testing"

	"vigil/internal/model"
)

// A project row counts the sessions the Sessions list shows for that project and period: top-level sessions with
// activity in the period, including ones started before it.
func TestBreakdownCountsSessionsActiveInThePeriod(t *testing.T) {
	s := open(t)
	day := int64(24 * hourMillis)
	msg := func(sess, id string, at int64) model.MessageAdd {
		return model.MessageAdd{Source: "claudecode", SessionNativeID: sess, NativeID: id, Role: model.RoleUser, At: at,
			Parts: []model.Part{{Key: "0", Kind: model.KindText, Text: "work"}}}
	}
	_, err := s.Apply(ctx, Batch{LastSeq: 1, Items: []Item{{VaultSeq: 1, Muts: []model.Mutation{
		// Started yesterday, still working today.
		model.SessionUpsert{Source: "claudecode", NativeID: "old", Cwd: "/work/api", At: t0},
		msg("old", "m1", t0),
		msg("old", "m2", t0+day+int64(hourMillis)),
		// Its subagent: work is rolled up, but it is not a session of its own in the list.
		model.SessionUpsert{Source: "claudecode", NativeID: "old/agent-a", ParentNativeID: "old", Relation: model.RelationSubagent, Cwd: "/work/api", At: t0 + day},
		msg("old/agent-a", "m3", t0+day+int64(2*hourMillis)),
		// Only active yesterday.
		model.SessionUpsert{Source: "claudecode", NativeID: "done", Cwd: "/work/api", At: t0},
		msg("done", "m4", t0+int64(hourMillis)),
		// Starts after the period.
		model.SessionUpsert{Source: "claudecode", NativeID: "later", Cwd: "/work/api", At: t0 + 3*day},
		msg("later", "m5", t0+3*day),
	}}}})
	if err != nil {
		t.Fatal(err)
	}
	today := Range{From: t0 + day, To: t0 + 2*day}
	rows, err := s.Breakdown(ctx, today, "project", 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Key != "/work/api" || rows[0].Messages != 2 || rows[0].Sessions != 1 {
		t.Fatalf("today's project rows = %+v, want /work/api with 2 messages and 1 session", rows)
	}
	list, err := s.ListSessions(ctx, SessionFilter{Project: "/work/api", From: today.From, Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if n := countTopLevelBefore(list, today.To); n != rows[0].Sessions {
		t.Fatalf("list shows %d sessions, breakdown says %d", n, rows[0].Sessions)
	}
}

func countTopLevelBefore(list []Session, to int64) int64 {
	var n int64
	for _, x := range list {
		if x.Relation != model.RelationSubagent && x.StartedAt < to {
			n++
		}
	}
	return n
}
