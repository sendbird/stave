import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Conversation,
  ConversationContent,
} from "@/components/ai-elements/conversation";

function ConversationScrollZoomFixture() {
  const [expanded, setExpanded] = useState(false);

  return (
    <>
      <Conversation style={{ width: 300, height: 201 }}>
        <ConversationContent
          autoScrollKey={expanded ? 1 : 0}
          data-testid="zoomed-transcript"
          style={{ zoom: 1.1 }}
          withInnerLayout={false}
        >
          <div style={{ height: expanded ? 1157.5 : 997.5 }}>
            {expanded ? "Additional output" : "Conversation history"}
          </div>
        </ConversationContent>
      </Conversation>
      <button type="button" onClick={() => setExpanded(true)}>
        Grow output
      </button>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<ConversationScrollZoomFixture />);
