import torch
import torch.nn as nn
import torch.optim as optim
from torchvision import datasets, transforms, models
from torch.utils.data import DataLoader

# Try to use tqdm for a fancy progress bar; fall back to an identity wrapper
try:
    from tqdm import tqdm as _tqdm

    def tqdm(x, *args, **kwargs):
        # Real tqdm – wrap and return the iterator
        return _tqdm(x, *args, **kwargs)

    TQDM_AVAILABLE = True
except ImportError:
    def tqdm(x, *args, **kwargs):
        # No tqdm installed – just return the original iterable
        return x

    TQDM_AVAILABLE = False

# ----------------------------
# 1. Hyperparameters
# ----------------------------
BATCH_SIZE = 16
LR = 0.001
EPOCHS = 5
DATA_DIR = "data/img"

# ----------------------------
# 2. Transforms
# ----------------------------
transform = transforms.Compose([
    transforms.Resize((224, 224)),
    transforms.ToTensor(),
])

# ----------------------------
# 3. Dataloader
# ----------------------------
train_data = datasets.ImageFolder(DATA_DIR, transform=transform)
train_loader = DataLoader(train_data, batch_size=BATCH_SIZE, shuffle=True)

num_classes = len(train_data.classes)

# ----------------------------
# 4. Lightweight CNN (MobileNetV2)
# ----------------------------
model = models.mobilenet_v2(weights=None)
model.classifier[1] = nn.Linear(1280, num_classes)

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
model.to(device)

# ----------------------------
# 5. Loss + Optimizer
# ----------------------------
criterion = nn.CrossEntropyLoss()
optimizer = optim.Adam(model.parameters(), lr=LR)

# ----------------------------
# 6. Training Loop (WITH PROGRESS BAR)
# ----------------------------
for epoch in range(EPOCHS):
    model.train()
    total_loss = 0

    progress_bar = tqdm(train_loader, desc=f"Epoch {epoch+1}/{EPOCHS}")

    for images, labels in progress_bar:
        images, labels = images.to(device), labels.to(device)

        optimizer.zero_grad()
        outputs = model(images)
        loss = criterion(outputs, labels)
        loss.backward()
        optimizer.step()

        total_loss += loss.item()
        if TQDM_AVAILABLE:
            progress_bar.set_postfix({"loss": total_loss})

    print(f"Epoch {epoch+1} Completed | Total Loss: {total_loss:.4f}")

# ----------------------------
# 7. Save Model
# ----------------------------
torch.save(model.state_dict(), "mobilenet_model.pth")
print("Model saved as mobilenet_model.pth")
