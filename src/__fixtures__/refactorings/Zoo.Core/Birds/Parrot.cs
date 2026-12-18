using System.Text;

namespace Zoo.Birds;

// Speak needs System.Text, which Bird.cs does not have: pulled up, Bird.cs gets the using
public class Parrot : Bird
{
    public string Speak(int times)
    {
        var text = new StringBuilder();
        for (var i = 0; i < times; i++) text.Append(Name).Append(' ');
        return text.ToString().Trim();
    }
}
