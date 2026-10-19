// Content for the Children's Resource Center tools (/children/tools.html).
// Data only: no behaviour, no storage. children.js renders it, and
// tests/web/children.test.mjs lints it (every scenario has choices and
// feedback, no blaming language, no empty strings). Keeping content here
// means a new scenario, feeling, or a Spanish set is a data change, not code.
//
// Language rules (CLAUDE.md rule 9): short sentences, no graphic detail,
// never "your fault", always a trusted-adult path, never a test with a score.
(function () {
  "use strict";

  var FEELINGS = [
    {
      id: "sad",
      name: "Sad",
      color: "#17b6ff",
      face: "frown",
      body: ["A heavy chest or a lump in your throat", "Tears, or wanting to cry", "Wanting to be alone or to be hugged"],
      helps: ["Tell someone, 'I feel sad.'", "Hug a pet, a pillow, or a person you trust", "Draw or write about it", "Let the tears come. Crying is okay for everyone."],
      tell: "the sad feeling stays for a long time, or you feel sad about something that happened at home.",
      truth: "Everyone feels sad sometimes. It is not a weak feeling. It means you care."
    },
    {
      id: "scared",
      name: "Scared",
      color: "#8b5cf6",
      face: "wide",
      body: ["A fast heartbeat", "Shaky hands or legs", "A tight tummy", "Wanting to hide or run"],
      helps: ["Go to a spot where you feel safe", "Try the Calm Corner breathing", "Hold something soft and squeeze it", "Find a trusted grown-up and stay near them"],
      tell: "you are scared of a person, or scared about what happens at home. Grown-ups who care want to know.",
      truth: "Being scared is your body trying to keep you safe. Telling a trusted grown-up is a brave thing to do."
    },
    {
      id: "mad",
      name: "Mad",
      color: "#ff3b4e",
      face: "angry",
      body: ["Hot face or hot ears", "Tight fists or a tight jaw", "Wanting to shout, stomp, or throw"],
      helps: ["Stomp your feet or squeeze a pillow (not a person)", "Breathe out slowly like blowing out a candle", "Say 'I feel mad because…'", "Run, jump, or move your body"],
      tell: "you feel mad a lot, or you feel mad about how someone treats you.",
      truth: "Mad is a normal feeling. Mad feelings are okay. Hurting people or things is not okay, and there are other ways to let it out."
    },
    {
      id: "worried",
      name: "Worried",
      color: "#ffb020",
      face: "flat",
      body: ["Thoughts that go round and round", "A tummy ache", "Trouble falling asleep", "Biting nails or fidgeting"],
      helps: ["Say the worry out loud to someone", "Try the 'spot it' game in the Calm Corner", "Write the worry on paper and put it in a box", "Ask a grown-up, 'Can you help me with this?'"],
      tell: "the worry is about someone getting hurt, or about keeping a secret.",
      truth: "Worries feel smaller when you share them. You do not have to carry a worry alone."
    },
    {
      id: "mixed",
      name: "Mixed up",
      color: "#ff2e9e",
      face: "confused",
      body: ["Feeling two things at once, like love and fear", "Not knowing what to think", "A foggy head"],
      helps: ["It is okay to feel more than one thing", "Name each feeling: 'I feel… and I also feel…'", "Talk it through with a trusted grown-up", "Give it time. Mixed-up feelings untangle slowly."],
      tell: "you feel mixed up about someone you love, especially if they sometimes scare you or hurt you.",
      truth: "You can love someone and still not like what they do. Both feelings can be true."
    },
    {
      id: "lonely",
      name: "Lonely",
      color: "#6fdcff",
      face: "frown",
      body: ["An empty feeling", "Wanting someone to notice you", "Feeling left out or different"],
      helps: ["Say hi to one person today", "Ask a grown-up to spend time with you", "Do something kind for someone", "Remember people who care about you"],
      tell: "you feel lonely most days, or you feel like no one would listen.",
      truth: "Lots of kids feel lonely sometimes, even in a crowd. It does not mean something is wrong with you."
    },
    {
      id: "happy",
      name: "Happy",
      color: "#ffcf6b",
      face: "smile",
      body: ["Light and bouncy", "Smiling without trying", "Lots of energy"],
      helps: ["Enjoy it!", "Tell someone what made you happy", "Remember this feeling for a hard day"],
      tell: "you would like to feel this way more often. A trusted grown-up can help you find more of the good stuff.",
      truth: "You deserve happy feelings. They are yours to keep."
    },
    {
      id: "calm",
      name: "Calm",
      color: "#3fbf7f",
      face: "smile",
      body: ["Slow breathing", "Soft shoulders", "A quiet head"],
      helps: ["Notice what helped you feel calm", "Do that thing again next time", "Take a slow breath and say 'I am okay right now.'"],
      tell: "you want help finding calm when things feel loud or scary at home.",
      truth: "Calm is a feeling you can practice. The Calm Corner is here any time."
    }
  ];

  var FEELING_SIZES = [
    { id: "small", label: "Small", tip: "A small feeling can be noticed and named. Try saying it out loud: 'I feel a little…'" },
    { id: "medium", label: "Medium", tip: "A medium feeling might need a calm tool. Try one in the Calm Corner, then see how it feels." },
    { id: "big", label: "Big", tip: "A big feeling needs a grown-up. Find someone you trust and say, 'I have a big feeling. Can you help?' You will not be in trouble for having a feeling." }
  ];

  var CALM = [
    {
      id: "flower-candle",
      name: "Flower and candle",
      kind: "breath",
      intro: "Smell a flower, then blow out a candle. Follow the circle. It grows when you breathe in and shrinks when you breathe out.",
      phases: [
        { name: "inhale", label: "Smell the flower", ms: 4000 },
        { name: "hold", label: "Hold it", ms: 2000 },
        { name: "exhale", label: "Blow out the candle", ms: 5000 },
        { name: "rest", label: "Rest", ms: 2000 }
      ]
    },
    {
      id: "spot-it",
      name: "Spot it",
      kind: "steps",
      intro: "Use your eyes, ears, hands, and nose to come back to right now. Say the answers in your head or out loud.",
      steps: [
        "Find 5 things you can see. Try to find 5 different colours.",
        "Find 4 things you can touch. Notice if they are soft, hard, warm, or cool.",
        "Listen for 3 sounds. Near sounds and far sounds both count.",
        "Find 2 things you can smell, or 2 smells you like.",
        "Think of 1 thing you like about yourself.",
        "Nice work. You can do this anywhere, any time."
      ]
    },
    {
      id: "squeeze",
      name: "Squeeze and let go",
      kind: "steps",
      intro: "Squeeze a part of your body tight, count to three, then let it go soft. Feel the difference.",
      steps: [
        "Make fists with your hands. Squeeze… 1… 2… 3… and let go. Let your fingers be floppy.",
        "Pull your shoulders up to your ears. Squeeze… 1… 2… 3… and let them drop.",
        "Scrunch your face like you ate a lemon. Squeeze… 1… 2… 3… and let it go smooth.",
        "Curl your toes. Squeeze… 1… 2… 3… and let them relax.",
        "Squeeze your whole body like a robot. Then melt like ice cream.",
        "Done. Your body knows how to let go. You can do this in bed, at school, anywhere."
      ]
    },
    {
      id: "countdown",
      name: "Count down",
      kind: "count",
      intro: "Watch the number. Take one slow breath for each number, from 10 down to 1.",
      from: 10,
      ms: 3500
    },
    {
      id: "safe-place",
      name: "My safe place",
      kind: "steps",
      intro: "Imagine a place where you feel safe and calm. It can be real or made up. You can close your eyes if you want to.",
      steps: [
        "Picture the place. Where is it? Is it inside or outside?",
        "What can you see there? Look around slowly.",
        "What can you hear there? Maybe quiet, maybe birds, maybe music.",
        "Is it warm or cool? What does the air feel like?",
        "Who or what is with you? A person, a pet, a toy, or just you.",
        "Take a slow breath. This place is yours. You can come back to it any time you need to."
      ]
    }
  ];

  var TRUSTED_ADULT = {
    traits: [
      { title: "Listens to you", detail: "They stop and pay attention when you talk. They do not laugh at you or say you are being silly." },
      { title: "Helps you feel safe", detail: "When you are near them, your body feels calmer. They do not scare you or hurt you." },
      { title: "Does not ask you to keep scary secrets", detail: "Safe grown-ups do not say 'don't tell anyone.' Surprises are fine. Scary secrets are not." },
      { title: "Tells the truth in a kind way", detail: "They are honest with you, even about hard things, and they are gentle about it." },
      { title: "Is not mean when you share a worry", detail: "You can tell them a problem and they help, instead of getting angry at you." },
      { title: "Helps you fix problems", detail: "They know who to call and what to do. You do not have to fix big things by yourself." }
    ],
    helpers: [
      "A parent", "A grandparent", "An aunt or uncle", "An older brother or sister", "A teacher", "A school counselor",
      "The school nurse", "A coach", "A doctor or nurse", "A neighbor you know well", "A friend's parent", "A faith leader",
      "A librarian", "An after-school helper", "A police officer"
    ],
    secrets: [
      { text: "Your family is planning a surprise party for your grandma.", kind: "surprise", why: "A surprise is told soon, and it makes someone happy. That is okay to keep for a little while." },
      { text: "A grown-up says, 'Don't tell anyone, or you will get in trouble.'", kind: "tell", why: "Safe grown-ups never say this. A scary secret is one you should tell a trusted grown-up about. You will not be in trouble." },
      { text: "Someone touched your private parts and said to keep it secret.", kind: "tell", why: "Your body belongs to you. This is never okay and never your fault. Tell a trusted grown-up, and keep telling until someone helps." },
      { text: "Your friend got a puppy and wants to surprise their sister after school.", kind: "surprise", why: "This is a happy surprise that will be shared soon. That is okay." },
      { text: "A grown-up at home hurt someone and said it is nobody's business.", kind: "tell", why: "When someone gets hurt, it is a safe thing to tell. Telling is how people get help. It is not tattling." },
      { text: "Someone you chat with online says to keep your chats secret from your parents.", kind: "tell", why: "People online who ask for secrets are not safe. Stop chatting and tell a trusted grown-up." },
      { text: "You broke a cup by accident and feel bad about it.", kind: "tell", why: "A mistake is not a secret you have to carry. Telling a trusted grown-up will feel better, and accidents happen to everyone." }
    ]
  };

  var SCENARIOS = {
    kids: [
      {
        text: "The grown-ups at home are yelling, and it is getting scary.",
        choices: [
          { text: "Get in the middle to make them stop.", tone: "think", feedback: "It makes sense to want to stop it. But getting in the middle can get you hurt. It is not your job to stop grown-ups. Your job is to get yourself safe." },
          { text: "Go to my safe spot, and call 911 if someone gets hurt.", tone: "good", feedback: "Yes. A safe spot could be your room, a neighbor's house, or anywhere away from the shouting. If someone is hurt, call 911 and say your name and where you are." },
          { text: "Hide, and never tell anyone about it.", tone: "okay", feedback: "Hiding to stay safe is smart. The second part is the hard one: telling a trusted grown-up later is how things can get better. It is not tattling." }
        ]
      },
      {
        text: "A grown-up you know says, 'This is our secret. Don't tell.' It makes you feel icky inside.",
        choices: [
          { text: "Keep the secret so they are not angry.", tone: "think", feedback: "That icky feeling is a signal. Safe grown-ups do not ask kids to keep secrets like that. You are allowed to tell, and you will not be in trouble." },
          { text: "Tell a trusted grown-up what happened.", tone: "good", feedback: "Yes. Pick someone from your trusted grown-ups list. If the first person does not help, tell another. Keep telling until someone helps." },
          { text: "Tell my best friend, but nobody else.", tone: "okay", feedback: "Telling a friend is a start, and it shows you know something is wrong. A friend cannot fix it, though. A trusted grown-up can. Maybe your friend can come with you to tell." }
        ]
      },
      {
        text: "Someone in an online game asks for your address, or for a picture of you.",
        choices: [
          { text: "Send it. They seem nice.", tone: "think", feedback: "People online can pretend to be anyone, even another kid. Never share your address, your school, or pictures with someone online, even if they seem nice." },
          { text: "Say no, stop chatting, and tell a grown-up.", tone: "good", feedback: "Perfect. You do not owe anyone online an answer. Telling a grown-up helps them keep you safe, and you are not in trouble for being asked." },
          { text: "Just block them and move on.", tone: "okay", feedback: "Blocking is a good move. Telling a grown-up too is even better, because they can report it and check that you are okay." }
        ]
      },
      {
        text: "Your friend tells you that someone hurts them at home.",
        choices: [
          { text: "Promise to never, ever tell.", tone: "think", feedback: "Your friend trusts you, and that matters. But a promise like this keeps them stuck. The kindest thing a friend can do is help them get a grown-up's help." },
          { text: "Tell a trusted grown-up, like a teacher or school counselor.", tone: "good", feedback: "Yes. This is being a good friend, not a bad one. Grown-ups like teachers and counselors know how to help kids be safe." },
          { text: "Tell them to be extra good so it stops.", tone: "think", feedback: "It is not your friend's fault, and being 'good' will not fix it. Nobody deserves to be hurt, no matter how they behave. A grown-up needs to know." }
        ]
      },
      {
        text: "Someone touches you in a way you do not like, or that feels wrong.",
        choices: [
          { text: "Say 'Stop, I don't like that,' then tell a trusted grown-up.", tone: "good", feedback: "Yes. Your body belongs to you. You can say no to anyone, even a grown-up or a family member. Then tell someone you trust, and keep telling until they help." },
          { text: "Keep quiet so I do not get in trouble.", tone: "think", feedback: "You will not be in trouble. The person who did it is the one who did something wrong. Telling is safe, and it is the right thing to do." },
          { text: "Think it must be my fault somehow.", tone: "think", feedback: "It is never, ever a kid's fault. Not because of what you wore, or said, or did. Please tell a trusted grown-up. They will believe you." }
        ]
      },
      {
        text: "There was a big fight at home. Now it is night, and you feel scared and cannot sleep.",
        choices: [
          { text: "Try a Calm Corner tool, and tell a trusted grown-up tomorrow.", tone: "good", feedback: "Good plan. Flower-and-candle breathing or 'My safe place' can help your body settle. In the morning, tell someone how scary it was. You should not have to carry that alone." },
          { text: "Stay awake all night to keep watch.", tone: "think", feedback: "It makes sense to want to keep watch. But keeping everyone safe is a grown-up's job, not yours. Your job is to rest and to tell a grown-up you trust." },
          { text: "Call or text a grown-up I trust if I feel unsafe right now.", tone: "good", feedback: "Yes. If you feel unsafe right now, it is okay to reach out, even at night. And if someone is being hurt, call 911." }
        ]
      },
      {
        text: "A grown-up says, 'You made me angry. This is your fault.'",
        choices: [
          { text: "Believe it, and try harder to be perfect.", tone: "think", feedback: "Grown-ups are in charge of their own feelings and actions. Nothing a kid does makes it okay for a grown-up to hurt or scare them. It is not your fault." },
          { text: "Remember it is not my fault, and tell a trusted grown-up.", tone: "good", feedback: "Yes. Say it to yourself: 'It is not my fault.' Then tell someone you trust what was said. They can help." }
        ]
      }
    ],
    teens: [
      {
        text: "Your partner wants your passwords and checks your phone 'to prove you trust them.'",
        choices: [
          { text: "Hand them over. It is easier than fighting about it.", tone: "think", feedback: "Trust is not proven by giving up privacy. Checking your phone and demanding passwords is a control tactic, and it usually grows. You are allowed to keep your accounts to yourself." },
          { text: "Say no. My phone and my accounts are mine.", tone: "good", feedback: "Yes. A healthy partner respects a no. If saying no leads to anger, guilt trips, or threats, that is a warning sign worth talking through with someone you trust or with love is respect." },
          { text: "Share them 'just this once' to calm things down.", tone: "think", feedback: "Once tends to become always. Calming things down by giving up your privacy teaches the other person that pressure works. You deserve a relationship where you do not have to." }
        ]
      },
      {
        text: "Someone you are dating keeps pressuring you to send a nude photo.",
        choices: [
          { text: "Send one so they will stop asking.", tone: "think", feedback: "Pressure is not consent, and photos can be shared, saved, or used against you. Anyone who keeps pushing after you say no is not respecting you. You never owe anyone a photo." },
          { text: "Say no, and talk to someone I trust if they keep pushing.", tone: "good", feedback: "Yes. A no is a complete answer. If a photo of you (under 18) ever gets shared, Take It Down (takeitdown.ncmec.org) can help remove it, and it is not your fault." },
          { text: "Ask my friends what they would do.", tone: "okay", feedback: "Friends can be a good first step. A trusted adult, or love is respect by text (LOVEIS to 22522), can help you work out what to do next." }
        ]
      },
      {
        text: "Your friend's partner texts them nonstop and gets angry when they hang out with you.",
        choices: [
          { text: "Tell them to dump that person right now.", tone: "think", feedback: "You are right to be concerned. But ultimatums can push a friend away and leave them more isolated, which is what a controlling partner wants. Staying close matters more." },
          { text: "Tell them I am worried, listen without judging, and share where they can get help.", tone: "good", feedback: "Yes. 'I've noticed… and I'm worried about you' keeps the door open. love is respect (1-866-331-9474, or text LOVEIS to 22522) is built for exactly this." },
          { text: "Stay out of it. It is their relationship.", tone: "think", feedback: "It is their relationship, but isolation is how abuse works. You do not have to fix it, just keep being a friend and keep the door open." }
        ]
      },
      {
        text: "Someone shared a private photo of you without your permission.",
        choices: [
          { text: "It is my fault for taking it, so I should just deal with it.", tone: "think", feedback: "It is not your fault. The person who shared it broke your trust and may have broken the law. You deserve help, not blame." },
          { text: "Tell a trusted adult, report it to the app, and use Take It Down if I am under 18.", tone: "good", feedback: "Yes. Take It Down (NCMEC) can help get images of someone under 18 removed from participating platforms, and you can stay anonymous. The CyberTipline (report.cybertip.org) takes reports too." },
          { text: "Threaten to share something of theirs back.", tone: "think", feedback: "Understandable anger, but sharing their images could put you at legal risk and it does not undo the harm. Reporting and getting a trusted adult involved works better." }
        ]
      },
      {
        text: "Your partner says, 'If you really loved me, you would…'",
        choices: [
          { text: "Go along with it. I do love them.", tone: "think", feedback: "Love is not a reason to do something you do not want to do. 'If you loved me' is pressure dressed up as love. You can love someone and still say no." },
          { text: "Notice the pressure, and say no.", tone: "good", feedback: "Yes. Healthy love does not use guilt. If no is not accepted, that tells you something important about the relationship." }
        ]
      },
      {
        text: "A parent or caregiver hurts you at home and says it is 'family business.'",
        choices: [
          { text: "Keep it inside. Nobody can help with family stuff.", tone: "think", feedback: "People can help, and they want to. What happens at home is not something you have to carry alone. Being hurt is never your fault." },
          { text: "Tell a trusted adult, or call or text Childhelp at 1-800-422-4453.", tone: "good", feedback: "Yes. A school counselor, a coach, a relative, or a friend's parent can help. Childhelp is free, confidential, and open 24/7 for anyone affected by child abuse." },
          { text: "Call 911 if I am in danger right now.", tone: "good", feedback: "Yes. If you are in danger right now, or someone is hurt, call 911. If you cannot speak safely, you can try texting 911 in many areas." }
        ]
      },
      {
        text: "Your partner hit you, then apologized and promised it will never happen again.",
        choices: [
          { text: "Accept the apology and keep it to myself.", tone: "think", feedback: "Apologies after hurting someone are common, and so is it happening again. You deserve support from someone outside the relationship, whatever you decide to do next." },
          { text: "Reach out to a trusted adult or love is respect, and make a safety plan.", tone: "good", feedback: "Yes. You do not have to break up or decide anything today. love is respect advocates (24/7, 1-866-331-9474, text LOVEIS to 22522) can help you think it through and plan for safety." }
        ]
      },
      {
        text: "Someone you met online says they love you and wants to meet alone.",
        choices: [
          { text: "Go, but do not tell anyone so they do not freak out.", tone: "think", feedback: "Secrecy is the warning sign here. Adults who want teens to keep things secret from parents and friends are not safe. Meeting alone, in secret, is how people get hurt." },
          { text: "Do not meet. Tell a trusted adult, and report the account.", tone: "good", feedback: "Yes. You are not in trouble for being contacted. The CyberTipline (report.cybertip.org) takes reports of adults targeting minors online." }
        ]
      },
      {
        text: "A friend is being bullied in a group chat.",
        choices: [
          { text: "Add a joke so it does not look like I am taking sides.", tone: "think", feedback: "Joining in, even a little, adds to the pile-on. Silence or a quick 'not cool' does more than it seems." },
          { text: "Do not share it, take screenshots, and tell a trusted adult.", tone: "good", feedback: "Yes. Screenshots help adults act. Reporting to the app helps too. Your friend will remember who had their back." },
          { text: "Tell them to just ignore it.", tone: "okay", feedback: "Ignoring can help sometimes, but it leaves your friend alone with it. Checking in on them and telling an adult is better." }
        ]
      }
    ]
  };

  var AUDIENCES = [
    { id: "kids", label: "Kids (6–9)" },
    { id: "teens", label: "Teens (10–17)" }
  ];

  var content = {
    feelings: FEELINGS,
    feelingSizes: FEELING_SIZES,
    calm: CALM,
    trustedAdult: TRUSTED_ADULT,
    scenarios: SCENARIOS,
    audiences: AUDIENCES
  };

  if (typeof window !== "undefined") window.ChildrenContent = content;
  if (typeof globalThis !== "undefined") globalThis.ChildrenContent = content;
})();
